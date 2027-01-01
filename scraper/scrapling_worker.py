#!/usr/bin/env python3
"""
Scrapling companion worker untuk sumber non-MangaDex (komiku, voratoon, shinigami).
Menerima argumen:
  --source  komiku | voratoon | shinigami | themanga | ikiru
  --mode    list | detail | pages
  --url     URL target

Strategi anti-bot:
  1. FetcherSession(impersonate="chrome") dengan stealthy_headers=True
  2. Jika masih terblokir Cloudflare (HTTP 403 atau halaman challenge),
     otomatis fallback ke StealthyFetcher.fetch(url, headless=True, solve_cloudflare=True)

Proxy opsional dibaca dari environment variable tanpa kredensial di kode:
  SCRAPER_PROXY_HOST, SCRAPER_PROXY_PORT, SCRAPER_PROXY_USER, SCRAPER_PROXY_PASS
"""

import argparse
import json
import os
import re
import sys
from urllib.parse import urljoin


def build_proxy_url():
    host = os.environ.get("SCRAPER_PROXY_HOST", "").strip()
    port = os.environ.get("SCRAPER_PROXY_PORT", "").strip()
    if not host or not port:
        return None
    user = os.environ.get("SCRAPER_PROXY_USER", "").strip()
    password = os.environ.get("SCRAPER_PROXY_PASS", "").strip()
    if user and password:
        return f"http://{user}:{password}@{host}:{port}"
    return f"http://{host}:{port}"


def is_cloudflare_challenge(status, html):
    if status == 403 or status == 503:
        return True
    low = (html or "").lower()
    return (
        "just a moment" in low
        or "attention required" in low
        or "cf-browser-verification" in low
        or "challenge-platform" in low
    )


def fetch_page(url, proxy_url=None):
    used_stealth = False
    status = None
    final_url = url
    html = ""

    # Tahap 1: FetcherSession (impersonate="chrome")
    try:
        from scrapling.fetchers import FetcherSession

        kwargs = {"impersonate": "chrome"}
        if proxy_url:
            kwargs["proxy"] = proxy_url

        with FetcherSession(**kwargs) as session:
            resp = session.get(url, stealthy_headers=True)
            status = getattr(resp, "status", None)
            final_url = str(getattr(resp, "url", url) or url)
            raw_body = getattr(resp, "body", b"")
            if isinstance(raw_body, bytes):
                html = raw_body.decode("utf-8", errors="replace")
            else:
                html = str(getattr(resp, "html_content", "") or raw_body or "")
    except Exception as exc:
        html = ""
        status = None
        print(f"[scrapling_worker] FetcherSession gagal: {exc}", file=sys.stderr)

    # Tahap 2: Fallback ke StealthyFetcher bila terkena blokir Cloudflare
    # (lewati StealthyFetcher bila cloudflareDetected=False dan SCRAPER_PROXY_HOST kosong)
    has_proxy_host = bool(os.environ.get("SCRAPER_PROXY_HOST", "").strip())
    cf_detected = is_cloudflare_challenge(status, html)
    is_spa_shell = bool(html) and len(html) < 5000 and ('id="root"' in html or "id='root'" in html)
    should_use_stealth = cf_detected or is_spa_shell or (not html and has_proxy_host)

    if should_use_stealth:
        used_stealth = True
        from scrapling.fetchers import StealthyFetcher

        fetch_kwargs = {
            "headless": True,
            "solve_cloudflare": True,
        }
        if is_spa_shell:
            fetch_kwargs["network_idle"] = True
            fetch_kwargs["wait"] = 2500
        if proxy_url:
            fetch_kwargs["proxy"] = proxy_url

        resp = StealthyFetcher.fetch(url, **fetch_kwargs)
        status = getattr(resp, "status", None)
        final_url = str(getattr(resp, "url", url) or url)
        raw_body = getattr(resp, "body", b"")
        if isinstance(raw_body, bytes):
            html = raw_body.decode("utf-8", errors="replace")
        else:
            html = str(getattr(resp, "html_content", "") or raw_body or "")

    return {
        "status": status,
        "finalUrl": final_url,
        "usedStealth": used_stealth,
        "cloudflareDetected": is_cloudflare_challenge(status, html),
        "html": html,
    }


def parse_chapter_num(text):
    m = re.search(r"(\d+(?:\.\d+)?)", str(text or ""))
    return float(m.group(1)) if m else None


def clean_text(val):
    return re.sub(r"\s+", " ", str(val or "")).strip()


def extract_json_payload(source, mode, base_url, fetch_result):
    html = fetch_result["html"]
    result = {
        "source": source,
        "mode": mode,
        "status": fetch_result["status"],
        "finalUrl": fetch_result["finalUrl"],
        "usedStealth": fetch_result["usedStealth"],
        "cloudflareDetected": fetch_result["cloudflareDetected"],
        "htmlBytes": len(html or ""),
        "items": [],
        "images": [],
        "detail": None,
        "reason": None,
    }

    if not html:
        result["reason"] = "HTML kosong dari Scrapling"
        return result

    # Untuk respons JSON murni (mis. api.voratoon.com)
    stripped = html.strip()
    if stripped.startswith("{") or stripped.startswith("["):
        try:
            result["json"] = json.loads(stripped)
            return result
        except Exception:
            pass

    from scrapling.parser import Adaptor

    doc = Adaptor(html, auto_match=False)

    if mode == "pages":
        selectors = [
            "#Baca_Komik img",
            ".reading-content img",
            "#readerarea img",
            ".chapter-content img",
        ]
        imgs = []
        for sel in selectors:
            for el in doc.css(sel):
                src = (
                    el.attrib.get("data-src")
                    or el.attrib.get("data-lazy-src")
                    or el.attrib.get("src")
                    or ""
                ).strip()
                if src and "data:image" not in src:
                    full = urljoin(base_url, src)
                    if full not in imgs:
                        imgs.append(full)
            if imgs:
                break
        result["images"] = imgs
        if not imgs:
            result["reason"] = "Tidak ada URL gambar chapter cocok dengan selector"
        return result

    if source == "shinigami" and mode == "detail":
        _m = re.search(r"/series/([0-9a-fA-F-]{8,})", base_url)
        if _m:
            try:
                from scrapling.fetchers import FetcherSession as _FetcherSession
                _mid = _m.group(1)
                _api = "https://" + "api." + "shinigami.io/v1"
                _origin = "https://" + "s2." + "shinigami.mx"
                with _FetcherSession(impersonate="chrome") as _s:
                    _r = _s.get(
                        f"{_api}/chapter/{_mid}/list?page=1&page_size=25&sort_by=chapter_number&sort_order=desc",
                        headers={"Origin": _origin, "Referer": _origin + "/"},
                    )
                    _raw = getattr(_r, "body", b"")
                    _txt = _raw.decode("utf-8", errors="replace") if isinstance(_raw, bytes) else str(_raw or "")
                    _data = json.loads(_txt).get("data") or []
                    _chapters = []
                    for _c in _data:
                        _cid = _c.get("chapter_id") or _c.get("id") or ""
                        _cnum = _c.get("chapter_number")
                        if not _cid or _cnum is None:
                            continue
                        _chapters.append({
                            "title": f"Chapter {_cnum}",
                            "chapter": str(_cnum),
                            "url": f"{_origin}/chapter/{_cid}",
                            "publishedAt": _c.get("release_date") or _c.get("created_at") or "",
                        })
                    result["detail"] = {"chapters": _chapters, "synopsis": "", "genres": []}
                    return result
            except Exception as _exc:
                print(f"[scrapling_worker] shinigami detail gagal: {_exc}", file=sys.stderr)

    if mode == "detail":
        title = clean_text(
            doc.css_first("h1, .post-title h1, .entry-title").text
            if doc.css_first("h1, .post-title h1, .entry-title")
            else ""
        )
        cover_el = doc.css_first(".ims img, .summary_image img, .thumb img, img[src*='cdn.ikiru.app'], img[src*='cvr.voratoon.me/prod/series/']")
        cover = ""
        if cover_el:
            raw_cover = (
                cover_el.attrib.get("data-src") or cover_el.attrib.get("src") or ""
            ).strip()
            # Pertahankan query signature untuk URL bertanda tangan (cdn.ikiru.app / cvr.voratoon.me)
            if "cdn.ikiru.app" in raw_cover or "cvr.voratoon.me" in raw_cover:
                cover = raw_cover
            else:
                cover = raw_cover.split("?")[0].strip()

        synopsis = clean_text(
            " ".join(
                el.text
                for el in doc.css(
                    ".sinopsis, .summary__content p, .entry-content[itemprop='description']"
                )
            )
        )
        genres = []
        for el in doc.css(".genre a, .genres-content a, .mgen a"):
            g = clean_text(el.text)
            if g and g not in genres:
                genres.append(g)

        chapters = []
        seen = set()

        if source == "voratoon":
            for link_el in doc.css(".chapters-section a[href*='/chapter/'], a[href*='/chapter/']"):
                href = (link_el.attrib.get("href") or "").strip()
                if not href or "/chapter/" not in href:
                    continue
                full_ch_url = urljoin(base_url, href)
                raw_label = clean_text(link_el.text or "")
                m_num = re.search(r"/chapter/(\d+(?:\.\d+)?)", href, re.I)
                ch_num = parse_chapter_num(raw_label)
                if ch_num is None and m_num:
                    ch_num = parse_chapter_num(m_num.group(1))
                if ch_num is None or ch_num in seen:
                    continue
                seen.add(ch_num)
                ch_title = raw_label if raw_label else f"Chapter {m_num.group(1) if m_num else ch_num}"
                chapters.append(
                    {
                        "chapterNumber": ch_num,
                        "chapterTitle": ch_title,
                        "url": full_ch_url,
                    }
                )
            if chapters:
                chapters.sort(key=lambda x: x["chapterNumber"], reverse=True)
                result["detail"] = {
                    "title": title,
                    "coverUrl": urljoin(base_url, cover) if cover else "",
                    "synopsis": synopsis,
                    "genres": genres,
                    "chapters": chapters,
                }
                return result

        chapters = []
        seen = set()
        for el in doc.css(
            "#Daftar_Chapter tr, li.wp-manga-chapter, #chapterlist li, .eplister li"
        ):
            link_el = el.css_first("a")
            if not link_el:
                continue
            href = link_el.attrib.get("href") or ""
            text_el = el.css_first(".judulseries") or link_el
            ch_text = clean_text(text_el.text)
            if not ch_text or "nomor chapter" in ch_text.lower():
                continue
            ch_num = parse_chapter_num(ch_text)
            if ch_num is None or ch_num in seen:
                continue
            seen.add(ch_num)
            chapters.append(
                {
                    "chapterNumber": ch_num,
                    "chapterTitle": ch_text,
                    "chapterUrl": urljoin(base_url, href),
                }
            )
        chapters.sort(key=lambda c: c["chapterNumber"])
        result["detail"] = {
            "title": title,
            "coverUrl": urljoin(base_url, cover) if cover else "",
            "synopsis": synopsis,
            "genres": genres,
            "chapters": chapters,
        }
        if not title:
            result["reason"] = "Judul tidak ditemukan di halaman detail"
        return result

    # mode == "list"
    items = []
    seen_urls = set()

    if source == "komiku":
        # Ekstrak tiap item komik dari elemen induk yang memiliki heading h3
        for h3 in doc.css("h3"):
            title = clean_text(h3.text)
            if not title or len(title) < 2:
                continue
            parent = h3.parent
            card = parent
            for _ in range(3):
                if card is None:
                    break
                if card.css_first("a[href]") and card.css_first("img"):
                    break
                card = card.parent
            container = card or parent or h3
            link_el = container.css_first("a[href]")
            if not link_el:
                continue
            href = link_el.attrib.get("href") or ""
            if not href:
                continue
            full_url = urljoin(base_url, href)
            if full_url in seen_urls:
                continue
            seen_urls.add(full_url)

            card_text = clean_text(container.text)
            ch_match = re.search(r"(?:ch\.?|chapter)\s*\d+(?:\.\d+)?", card_text, re.I)
            ch_text = ch_match.group(0) if ch_match else ""
            type_match = re.search(r"\b(manga|manhwa|manhua|komik)\b", card_text, re.I)
            raw_type = type_match.group(1).capitalize() if type_match else "Manga"
            if raw_type == "Komik":
                raw_type = "Manga"

            img_el = container.css_first("img")
            cover = ""
            if img_el:
                cover = (
                    img_el.attrib.get("data-src") or img_el.attrib.get("src") or ""
                ).split("?")[0].strip()

            items.append(
                {
                    "title": title,
                    "url": full_url,
                    "coverUrl": urljoin(base_url, cover) if cover else "",
                    "chapterText": ch_text,
                    "type": raw_type,
                }
            )
    else:
        cards = doc.css(
            ".bge, .page-item-detail, .listupd .bsx, .bs, .uta, article, a[href*='/manga/'], a[href*='/series/']"
        )
        for card in cards:
            link_el = card if card.tag == "a" else (card.css_first(".kan a") or card.css_first("a"))
            if not link_el:
                continue
            href = link_el.attrib.get("href") or ""
            if not href or "/chapter" in href:
                continue
            full_url = urljoin(base_url, href)
            if full_url in seen_urls:
                continue
            seen_urls.add(full_url)

            title_el = card.css_first("h3, h4, .tt, .post-title a, .luf h4") if card.tag != "a" else None
            title = clean_text(
                (title_el.text if title_el else "")
                or link_el.attrib.get("title")
                or (card.text if card.tag == "a" else "")
                or re.sub(r'^cover\s+', '', (card.css_first('img').attrib.get('alt', '') if card.css_first('img') else ''), flags=re.I)
                or ""
            )
            if not title or len(title) < 2:
                continue
            img_el = card.css_first("img")
            cover = ""
            if img_el:
                raw_cover = (
                    img_el.attrib.get("data-src") or img_el.attrib.get("src") or ""
                ).strip()
                if "cdn.ikiru.app" in raw_cover or "cvr.voratoon.me" in raw_cover:
                    cover = raw_cover
                else:
                    cover = raw_cover.split("?")[0].strip()

            ch_text = ""
            raw_type = None
            if source == "ikiru":
                card_text = clean_text(card.text if card.tag != "a" else "")
                m_ch = re.search(r"(?:ch\.?|chapter|bab)\s*\d+(?:\.\d+)?", card_text, re.I)
                ch_text = m_ch.group(0) if m_ch else ""
                if "/novel/" in full_url.lower() or re.search(r"\bbab\s*\d+", ch_text, re.I):
                    raw_type = "Novel"

            item_obj = {
                "title": title,
                "url": full_url,
                "coverUrl": urljoin(base_url, cover) if cover else "",
            }
            if ch_text:
                item_obj["chapterText"] = ch_text
            if raw_type:
                item_obj["type"] = raw_type
            items.append(item_obj)

    if source == "shinigami" and not items:
        try:
            api_base = "https://" + "api." + "shinigami.io/v1"
            sg_origin = "https://" + "s2." + "shinigami.mx"
            from scrapling.fetchers import FetcherSession as _FetcherSession
            with _FetcherSession(impersonate="chrome") as _s:
                _r = _s.get(
                    f"{api_base}/manga/list",
                    headers={"Origin": sg_origin, "Referer": sg_origin + "/"},
                )
                _raw_body = getattr(_r, "body", b"")
                _text = (
                    _raw_body.decode("utf-8", errors="replace")
                    if isinstance(_raw_body, bytes)
                    else str(_raw_body or "")
                ).strip()
                _payload = json.loads(_text)
                for _row in _payload.get("data") or []:
                    _mid = (_row.get("manga_id") or "").strip()
                    _title = clean_text(_row.get("title") or "")
                    if not _mid or not _title:
                        continue
                    _cover = (
                        _row.get("cover_portrait_url")
                        or _row.get("cover_image_url")
                        or ""
                    ).strip()
                    _fmts = (_row.get("taxonomy") or {}).get("Format") or []
                    _fmt = (_fmts[0].get("name") if _fmts else None) or "Manga"
                    _latest = _row.get("latest_chapter_number")
                    _obj = {
                        "title": _title,
                        "url": f"{sg_origin}/series/{_mid}",
                        "coverUrl": _cover,
                        "type": _fmt,
                    }
                    if _latest is not None:
                        _obj["chapterText"] = f"Chapter {_latest}"
                    items.append(_obj)
        except Exception as _exc:
            print(f"[scrapling_worker] shinigami API gagal: {_exc}", file=sys.stderr)

    result["items"] = items
    if not items:
        result["reason"] = "0 item cocok dengan selector daftar HTML"
    return result


from scrapling.parser import Selector
if not hasattr(Selector, 'css_first'):
    def _css_first(self, query, *args, **kwargs):
        res = self.css(query, *args, **kwargs)
        return res[0] if res else None
    Selector.css_first = _css_first

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

def main():
    parser = argparse.ArgumentParser(description="MetoyaTL Scrapling worker")
    parser.add_argument(
        "--source", required=True, choices=["komiku", "voratoon", "shinigami", "themanga", "ikiru"]
    )
    parser.add_argument("--mode", required=True, choices=["list", "detail", "pages"])
    parser.add_argument("--url", required=True)
    args = parser.parse_args()

    proxy_url = build_proxy_url()
    try:
        fetched = fetch_page(args.url, proxy_url=proxy_url)
        output = extract_json_payload(args.source, args.mode, args.url, fetched)
        print(json.dumps(output, ensure_ascii=False))
    except Exception as exc:
        err_payload = {
            "source": args.source,
            "mode": args.mode,
            "status": None,
            "finalUrl": args.url,
            "usedStealth": False,
            "cloudflareDetected": False,
            "items": [],
            "images": [],
            "detail": None,
            "error": str(exc),
            "reason": f"Exception di scrapling_worker: {exc}",
        }
        print(json.dumps(err_payload, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
