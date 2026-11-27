#!/usr/bin/env python3
"""Assess the quality of saved provider-doc snapshots.

This checks whether each archived response body looks like a usable provider
documentation page rather than a generic shell, access wall, or error page.

The text is measured as a reader sees it offline: the explorer serves a
snapshot with scripts and network requests blocked, so only the saved HTML and
its inline styles render. The visible text therefore leaves out <head>,
script, style, noscript and template content, elements marked hidden or styled
display:none / visibility:hidden (inline, or by a simple rule in an inline
<style> block, including custom elements that stay undefined without
scripts), and form controls. Stylesheets loaded from elsewhere do not apply
offline and are not read. A page whose content (outside its navigation, header
and footer) has fewer than MIN_READABLE_WORDS visible words is flagged
no_readable_text_offline and rated weak. Nothing is fetched: only the saved
files are read.
"""

from __future__ import annotations

import argparse
import gzip
import html
import json
import re
import zlib
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlparse


BASE_DIR = Path(__file__).resolve().parents[2]
EVIDENCE_DIR = BASE_DIR / "benchmark" / "vibench" / "evidence"
GENERATED_DIR = EVIDENCE_DIR / "generated"
MANIFEST_FILE = GENERATED_DIR / "provider_doc_snapshots.json"
QUALITY_FILE = GENERATED_DIR / "provider_doc_snapshot_quality.json"
QUALITY_SUMMARY_FILE = GENERATED_DIR / "provider_doc_snapshot_quality_summary.json"
QUALITY_REPORT_FILE = GENERATED_DIR / "provider_doc_snapshot_quality_report.md"

GENERIC_TITLES = {
    "ibm cloud docs",
    "ibm documentation",
    "documentation",
    "docs",
}

STRONG_FAILURE_PHRASES = [
    "page not found",
    "access denied",
    "forbidden",
    "redirecting",
    "just a moment",
    "verify you are human",
    "you need to enable javascript",
    "enable javascript to run this app",
    "service unavailable",
    "internal server error",
    "application error",
    "temporarily unavailable",
    "request blocked",
]

TOKEN_STOPWORDS = {
    "alibaba",
    "alibabacloud",
    "api",
    "apis",
    "amazon",
    "amazonaws",
    "com",
    "cloud",
    "datadog",
    "datadoghq",
    "developer",
    "developers",
    "dev",
    "detail",
    "doc",
    "docs",
    "documentation",
    "en",
    "help",
    "html",
    "http",
    "https",
    "ibm",
    "index",
    "latest",
    "microsoft",
    "overview",
    "openai",
    "product",
    "products",
    "reference",
    "rest",
    "topic",
    "topics",
    "us",
    "v1",
    "v2",
    "v3",
    "what",
    "www",
}

try:
    import brotli  # type: ignore
except Exception:  # pragma: no cover - optional dependency
    brotli = None

# Fewer visible content words than this and the snapshot shows no documentation offline.
MIN_READABLE_WORDS = 10

_VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "keygen", "link",
    "meta", "param", "source", "track", "wbr",
}
# Content a browser does not show as page text with scripts blocked.
_UNRENDERED_TAGS = {
    "head", "title", "script", "style", "noscript", "template", "iframe", "object",
    "select", "textarea",
}
_PAGE_CHROME_TAGS = {"nav", "header", "footer"}
_PAGE_CHROME_ROLES = {"navigation", "banner", "contentinfo"}
_HIDING_DECLARATION = re.compile(r"(?:^|[;{\s])(?:display\s*:\s*none|visibility\s*:\s*hidden)\b", re.IGNORECASE)
_SIMPLE_SELECTOR = re.compile(
    r"^(?P<tag>[a-z][a-z0-9-]*)?(?P<rest>(?:[.#][A-Za-z0-9_-]+)*)(?P<undefined>:not\(:defined\))?$"
)


def _inline_hiding_rules(page: str) -> list[tuple[str | None, set[str], set[str], bool]]:
    """Simple selectors that the page's own <style> blocks hide.

    Returns (tag, classes, ids, only_undefined) tuples for rules such as
    `.x { display: none }`, `div#y { visibility: hidden }` or
    `c4d-leadspace:not(:defined) { display: none }`. Rules inside @media and
    other at-rules, and compound or descendant selectors, are ignored.
    """
    rules = []
    for block in re.findall(r"<style\b[^>]*>(.*?)</style>", page, re.IGNORECASE | re.DOTALL):
        block = re.sub(r"/\*.*?\*/", "", block, flags=re.DOTALL)
        previous = None
        while previous != block:
            previous = block
            block = re.sub(r"@[^{}]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}", "", block)
        for selectors, declarations in re.findall(r"([^{}]+)\{([^{}]*)\}", block):
            if not _HIDING_DECLARATION.search(" " + declarations):
                continue
            for selector in selectors.split(","):
                match = _SIMPLE_SELECTOR.match(selector.strip())
                if not match or not (match.group("tag") or match.group("rest")):
                    continue
                rules.append((
                    match.group("tag"),
                    set(re.findall(r"\.([A-Za-z0-9_-]+)", match.group("rest"))),
                    set(re.findall(r"#([A-Za-z0-9_-]+)", match.group("rest"))),
                    bool(match.group("undefined")),
                ))
    return rules


class _SnapshotTextExtractor(HTMLParser):
    """One pass over a saved page, collecting three texts.

    source: all text outside script, style and noscript, hidden or not.
    visible: the text a reader sees with scripts and remote stylesheets blocked.
    content: the visible text outside navigation, header and footer.
    """

    _NO_SOURCE_TEXT = {"script", "style", "noscript"}

    def __init__(self, hiding_rules) -> None:
        super().__init__(convert_charrefs=True)
        self._rules = hiding_rules
        self._open: list[tuple[str, bool, bool, bool]] = []  # (tag, source, visible, content)
        self.parts: dict[str, list[str]] = {"source": [], "visible": [], "content": []}

    def _hidden_by_rule(self, tag: str, attrs: dict) -> bool:
        classes = set(attrs.get("class", "").split())
        element_id = attrs.get("id")
        for rule_tag, rule_classes, rule_ids, only_undefined in self._rules:
            if rule_tag and rule_tag != tag:
                continue
            if only_undefined and "-" not in tag:  # only custom elements stay undefined
                continue
            if not rule_classes <= classes or (rule_ids and element_id not in rule_ids):
                continue
            return True
        return False

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag in _VOID_TAGS:
            return
        attrs = {name: (value or "") for name, value in attrs}
        _, source, visible, content = self._open[-1] if self._open else ("", True, True, True)
        source = source and tag not in self._NO_SOURCE_TEXT
        visible = visible and not (
            tag in _UNRENDERED_TAGS
            or "hidden" in attrs
            or (tag == "dialog" and "open" not in attrs)
            or bool(_HIDING_DECLARATION.search(" " + attrs.get("style", "")))
            or self._hidden_by_rule(tag, attrs)
        )
        content = content and visible and not (tag in _PAGE_CHROME_TAGS or attrs.get("role") in _PAGE_CHROME_ROLES)
        self._open.append((tag, source, visible, content))

    def handle_endtag(self, tag: str) -> None:
        for index in range(len(self._open) - 1, -1, -1):
            if self._open[index][0] == tag:
                del self._open[index:]
                return

    def handle_data(self, data: str) -> None:
        cleaned = re.sub(r"\s+", " ", data).strip()
        if not cleaned:
            return
        _, source, visible, content = self._open[-1] if self._open else ("", True, True, True)
        for name, keep in (("source", source), ("visible", visible), ("content", content)):
            if keep:
                self.parts[name].append(cleaned)

    def texts(self) -> dict[str, str]:
        return {name: re.sub(r"\s+", " ", " ".join(parts)).strip() for name, parts in self.parts.items()}


def _extract_snapshot_texts(page: str) -> dict[str, str]:
    """{"source", "visible", "content"} texts of a saved page (see _SnapshotTextExtractor)."""
    parser = _SnapshotTextExtractor(_inline_hiding_rules(page))
    parser.feed(page)
    parser.close()
    return parser.texts()


def _extract_offline_text(page: str, skip_page_chrome: bool = False) -> str:
    """The text a reader sees offline; with skip_page_chrome, only outside nav/header/footer."""
    return _extract_snapshot_texts(page)["content" if skip_page_chrome else "visible"]


def _extract_tag_text(page: str, tag: str) -> str:
    match = re.search(rf"<{tag}[^>]*>(.*?)</{tag}>", page, re.IGNORECASE | re.DOTALL)
    if not match:
        return ""
    inner = re.sub(r"<[^>]+>", " ", match.group(1))
    return re.sub(r"\s+", " ", html.unescape(inner)).strip()


def _extract_embedded_aws_landing_tag(page: str, tag: str) -> str:
    match = re.search(r'id=["\']landing-page-xml["\'][^>]*value=["\']([^"\']+)["\']', page, re.IGNORECASE)
    if not match:
        return ""
    decoded = unquote(match.group(1))
    return _extract_tag_text(decoded, tag)


def _extract_tokens(text: str) -> set[str]:
    tokens = {
        token
        for token in re.findall(r"[a-z0-9]+", text.lower())
        if token not in TOKEN_STOPWORDS and (len(token) >= 4 or token in {"s3", "kms", "ocr", "oidc"})
    }
    return tokens


def _url_tokens(url: str) -> set[str]:
    parsed = urlparse(url)
    raw = "_".join([parsed.netloc, unquote(parsed.path), unquote(parsed.query)])
    return _extract_tokens(raw)


def _read_snapshot_text(snapshot_path: Path) -> str:
    raw_bytes = snapshot_path.read_bytes()
    if raw_bytes.startswith(b"\x1f\x8b"):
        try:
            raw_bytes = gzip.decompress(raw_bytes)
        except Exception:
            pass
    elif brotli is not None:
        try:
            raw_bytes = brotli.decompress(raw_bytes)
        except Exception:
            pass
    else:
        try:
            raw_bytes = zlib.decompress(raw_bytes)
        except Exception:
            pass
    return raw_bytes.decode("utf-8", errors="replace")


def assess_snapshot(entry: dict, evidence_dir: Path) -> dict:
    snapshot_path = evidence_dir / entry["snapshot_relpath"]
    raw = _read_snapshot_text(snapshot_path)
    title = _extract_tag_text(raw, "title")
    embedded_title = ""
    if not title:
        embedded_title = _extract_embedded_aws_landing_tag(raw, "title")
        title = embedded_title or title
    h1 = _extract_tag_text(raw, "h1")
    if not h1:
        h1 = _extract_embedded_aws_landing_tag(raw, "titleabbrev") or h1
    texts = _extract_snapshot_texts(raw)
    source_text, visible_text, content_text = texts["source"], texts["visible"], texts["content"]
    content_word_count = len(content_text.split())
    visible_head = visible_text[:4000]
    visible_excerpt = visible_text[:320]
    lower_head = visible_head.lower()
    lower_title = title.lower()
    lower_h1 = h1.lower()

    url_tokens = _url_tokens(entry["url"])
    heading_tokens = _extract_tokens(" ".join(part for part in [title, h1] if part))
    visible_tokens = _extract_tokens(visible_head)

    overlap_title = sorted(url_tokens & heading_tokens)
    overlap_visible = sorted(url_tokens & visible_tokens)

    flags: list[str] = []
    failure_hits = [phrase for phrase in STRONG_FAILURE_PHRASES if phrase in lower_head or phrase in lower_title or phrase in lower_h1]
    http_status = str(entry.get("http_status", ""))

    if content_word_count < MIN_READABLE_WORDS:
        flags.append("no_readable_text_offline")
    if not title:
        flags.append("missing_title")
    elif lower_title in GENERIC_TITLES:
        flags.append("generic_title")
    if not h1:
        flags.append("missing_h1")
    elif lower_h1 in GENERIC_TITLES:
        flags.append("generic_h1")
    if len(visible_text.split()) < 80:
        flags.append("minimal_visible_text")
    normalized_url = (entry.get("url") or "").rstrip("/")
    normalized_final_url = (entry.get("final_url") or "").rstrip("/")
    if url_tokens and not overlap_title and not overlap_visible:
        flags.append("low_url_token_overlap")
    if embedded_title:
        flags.append("embedded_title")
    if normalized_final_url and normalized_final_url != normalized_url:
        flags.append("redirected_snapshot")
    if http_status and http_status != "200":
        flags.append(f"non_200_status:{http_status}")
    if re.search(r"<meta[^>]+http-equiv=[\"']refresh[\"']", raw, re.IGNORECASE):
        flags.append("meta_refresh_redirect")
    if title.lower().startswith("404"):
        flags.append("failure_phrase:title_404")
    for hit in failure_hits:
        flags.append(f"failure_phrase:{hit}")

    specific_heading = bool(title and lower_title not in GENERIC_TITLES) or bool(h1 and lower_h1 not in GENERIC_TITLES)
    # A URL with no distinctive tokens (e.g. /products/app-id) cannot be matched, so it
    # does not count against the page, as for the low_url_token_overlap flag.
    usable_overlap = bool(overlap_title or overlap_visible) or not url_tokens

    soft_review_flags = {"missing_h1", "low_url_token_overlap", "redirected_snapshot"}
    if http_status and http_status != "200":
        quality = "weak"
    elif "no_readable_text_offline" in flags:
        quality = "weak"
    elif lower_title == "redirecting..." or lower_h1 == "redirecting...":
        quality = "weak"
    elif failure_hits and not specific_heading:
        quality = "weak"
    elif "failure_phrase:title_404" in flags:
        quality = "weak"
    elif "generic_title" in flags and "missing_h1" in flags and not usable_overlap:
        quality = "weak"
    elif "meta_refresh_redirect" in flags and not specific_heading:
        quality = "weak"
    elif "minimal_visible_text" in flags and not specific_heading:
        quality = "weak"
    elif specific_heading and usable_overlap and not failure_hits:
        quality = "good"
    elif specific_heading and not failure_hits and len(visible_text.split()) >= 120 and set(flags).issubset(soft_review_flags):
        quality = "good"
    else:
        quality = "review"

    return {
        "index": entry["index"],
        "proof_id": entry.get("proof_id"),
        "url": entry["url"],
        "final_url": entry.get("final_url"),
        "domain": urlparse(entry["url"]).netloc,
        "snapshot_relpath": entry["snapshot_relpath"],
        "http_status": entry.get("http_status"),
        "content_length": entry.get("content_length"),
        "title": title or None,
        "h1": h1 or None,
        # Words a reader sees offline; content excludes navigation, header and footer;
        # source counts all text in the saved file, hidden text included.
        "visible_word_count": len(visible_text.split()),
        "content_word_count": content_word_count,
        "source_word_count": len(source_text.split()),
        "url_token_overlap_title": overlap_title,
        "url_token_overlap_visible": overlap_visible[:20],
        "flags": flags,
        "quality": quality,
        "quality_reason": _quality_reason(quality, flags, http_status, visible_text, content_text, failure_hits),
        "visible_excerpt": visible_excerpt,
    }


def _quality_reason(quality, flags, http_status, visible_text, content_text, failure_hits):  # noqa: ANN001
    """One plain sentence on why a snapshot is not rated good (None when it is)."""
    if quality == "good":
        return None
    if "no_readable_text_offline" in flags:
        if http_status and http_status != "200":
            kind = "redirect" if http_status.startswith("3") else "response"
            detail = f"the saved response is an HTTP {http_status} {kind}"
        elif not visible_text:
            detail = "the saved page is blank without its scripts"
        elif not content_text:
            detail = "the saved page shows only its site navigation"
        else:
            detail = f"the saved page shows only “{content_text[:80]}”"
        return f"No readable text offline: {detail}."
    if http_status and http_status != "200":
        return f"The saved response is HTTP {http_status}, not the documentation page."
    if failure_hits:
        return f"The saved page shows “{failure_hits[0]}”."
    if "generic_title" in flags and "missing_h1" in flags:
        return "The saved page has a generic title and no heading."
    if "meta_refresh_redirect" in flags:
        return "The saved page is a redirect."
    if "minimal_visible_text" in flags:
        return "The saved page shows very little text offline."
    return "Check by hand: " + ", ".join(flag.replace("_", " ") for flag in flags) + "."


def build_report(summary: dict, records: list[dict]) -> str:
    lines = [
        "# Provider Doc Snapshot Quality",
        "",
        f"- Snapshot count: `{summary['snapshot_count']}`",
        f"- Quality counts: `{summary['quality_counts']}`",
        f"- Weak count: `{summary['weak_count']}`",
        f"- Review count: `{summary['review_count']}`",
        "",
        "Text is counted as a reader sees it offline (scripts and remote styles blocked);",
        f"a page with fewer than {MIN_READABLE_WORDS} visible content words is flagged `no_readable_text_offline`.",
        "",
        "## Weak Snapshots",
        "",
    ]
    weak = [record for record in records if record["quality"] == "weak"]
    if not weak:
        lines.append("- None")
    else:
        for record in weak:
            lines.append(
                f"- `{record['index']:03d}` `{record['domain']}`: "
                f"`{record['title'] or 'NO TITLE'}` | {record['quality_reason']} | "
                f"visible words={record['visible_word_count']} (source {record['source_word_count']}) | "
                f"flags={record['flags']} | `{record['url']}`"
            )

    lines.extend(["", "## Review Snapshots", ""])
    review = [record for record in records if record["quality"] == "review"]
    if not review:
        lines.append("- None")
    else:
        for record in review:
            lines.append(
                f"- `{record['index']:03d}` `{record['domain']}`: "
                f"`{record['title'] or 'NO TITLE'}` | {record['quality_reason']} | "
                f"visible words={record['visible_word_count']} (source {record['source_word_count']}) | "
                f"flags={record['flags']} | `{record['url']}`"
            )
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description="Assess saved provider-doc snapshot quality")
    parser.add_argument("--manifest", type=Path, default=MANIFEST_FILE)
    parser.add_argument("--quality-out", type=Path, default=QUALITY_FILE)
    parser.add_argument("--summary-out", type=Path, default=QUALITY_SUMMARY_FILE)
    parser.add_argument("--report-out", type=Path, default=QUALITY_REPORT_FILE)
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    records = [assess_snapshot(entry, EVIDENCE_DIR) for entry in manifest]
    quality_counts = Counter(record["quality"] for record in records)
    weak_records = [record for record in records if record["quality"] == "weak"]
    review_records = [record for record in records if record["quality"] == "review"]

    summary = {
        "audited_at_utc": manifest[0]["fetched_at_utc"] if manifest else None,
        "snapshot_count": len(records),
        "quality_counts": dict(sorted(quality_counts.items())),
        "weak_count": len(weak_records),
        "review_count": len(review_records),
        "weak_urls": [record["url"] for record in weak_records],
        "review_urls": [record["url"] for record in review_records],
    }

    args.quality_out.parent.mkdir(parents=True, exist_ok=True)
    args.summary_out.parent.mkdir(parents=True, exist_ok=True)
    args.report_out.parent.mkdir(parents=True, exist_ok=True)
    args.quality_out.write_text(json.dumps(records, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    args.summary_out.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    args.report_out.write_text(build_report(summary, records), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
