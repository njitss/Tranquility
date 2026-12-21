from __future__ import annotations

import re

_INLINE_FOOTNOTE_RE = re.compile(r"\[\s*(?:\d{1,4}|[a-z]|[†‡§*]+)\s*\]")
_SUPERSCRIPT_RE = re.compile(r"[\u00B2\u00B3\u00B9\u2070-\u2079]+")
_CHAPTER_NAV_PAREN_RE = re.compile(
    r"\(\s*(?:(?:ch(?:apter)?\.?)\s*\d+(?:\s+\d+)*(?:\s*(?:\.{2,}|…)\s*\d+)?|home)\s*\)",
    re.IGNORECASE,
)
_GLUED_VERSE_RE = re.compile(r"(?<![A-Za-z0-9_.])[1-9]\d?(?=[A-Z][a-z]+)")
_FOOTNOTE_SYMBOL_RE = re.compile(r"[†‡§¶]")
_DIVIDER_LINE_RE = re.compile(r"(?m)^\s*(?:[-*_=~•·—]\s*){3,}\s*$")
_ASTERISK_DIVIDER_RE = re.compile(r"(?:^|\s)(?:\*{3,}|\*(?:\s+\*){2,})(?=\s|$)")
_EDGE_DASH_DIVIDER_RE = re.compile(
    r"(?:^\s*(?:-{3,}|-(?:\s+-){2,})(?=\s|$)|(?<=\s)(?:-{3,}|-(?:\s+-){2,})\s*$)"
)
_EMPTY_BRACKETS_RE = re.compile(r"\(\s*[,;:\s]*\)|\[\s*[,;:\s]*\]")
_SPACE_BEFORE_PUNCT_RE = re.compile(r"\s+([,.;:?!])")

_NUMBER_LIMIT = 10**12
_ONES = (
    "",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
)
_TENS = (
    "",
    "",
    "twenty",
    "thirty",
    "forty",
    "fifty",
    "sixty",
    "seventy",
    "eighty",
    "ninety",
)
_SCALES = (
    (10**9, "billion"),
    (10**6, "million"),
    (10**3, "thousand"),
    (1, ""),
)

_CARDINAL_CORE = r"(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)"
_NUM_PREFIX_BOUNDARY = r"(?<![A-Za-z0-9_.\-/:$£€])(?<!\d,)"
_NUMBER_TOKEN_RE = re.compile(
    rf"{_NUM_PREFIX_BOUNDARY}(?:"
    rf"(?P<pct>-?{_CARDINAL_CORE}(?:\.\d+)?)%(?![A-Za-z0-9_])"
    rf"|(?P<ord>{_CARDINAL_CORE})(?P<ord_suffix>st|nd|rd|th|ST|ND|RD|TH)"
    rf"(?![A-Za-z0-9_/:]|-\d)(?!\.\d)"
    rf"|(?P<dec>-?{_CARDINAL_CORE}\.\d+)(?![A-Za-z0-9_/:\-])(?!\.\d)"
    rf"|(?P<int>-?{_CARDINAL_CORE})(?![A-Za-z0-9_/:])(?!\.\d)(?!-\d)(?!,\d)"
    rf")"
)
_ORDINAL_IRREGULAR = {
    "one": "first",
    "two": "second",
    "three": "third",
    "five": "fifth",
    "eight": "eighth",
    "nine": "ninth",
    "twelve": "twelfth",
}
_DIGIT_WORDS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine")


def _under_thousand(n: int) -> str:
    parts: list[str] = []
    if n >= 100:
        parts.append(f"{_ONES[n // 100]} hundred")
        n %= 100
    if n >= 20:
        ten = _TENS[n // 10]
        rem = n % 10
        parts.append(f"{ten}-{_ONES[rem]}" if rem else ten)
    elif n > 0:
        parts.append(_ONES[n])
    return " ".join(parts)


def _int_to_words(n: int) -> str:
    if n == 0:
        return "zero"
    parts: list[str] = []
    rem = n
    for scale_value, scale_name in _SCALES:
        chunk, rem = divmod(rem, scale_value)
        if chunk:
            chunk_words = _under_thousand(chunk)
            parts.append(f"{chunk_words} {scale_name}" if scale_name else chunk_words)
    return " ".join(parts)


def _cardinal_or_decimal_to_words(raw: str) -> str | None:
    negative = raw.startswith("-")
    unsigned = raw[1:] if negative else raw
    int_str, dot, frac_str = unsigned.partition(".")
    int_val = int(int_str.replace(",", ""))
    if int_val >= _NUMBER_LIMIT:
        return None
    body = _int_to_words(int_val)
    if dot:
        frac_words = " ".join(_DIGIT_WORDS[int(d)] for d in frac_str)
        body = f"{body} point {frac_words}"
    return f"minus {body}" if negative else body


def _valid_ordinal_suffix(n: int, suffix: str) -> bool:
    s = suffix.lower()
    if n % 100 in (11, 12, 13):
        return s == "th"
    return s == {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")


def _ordinal_to_words(n: int) -> str:
    if n == 0:
        return "zeroth"
    cardinal = _int_to_words(n)
    sep_idx = max(cardinal.rfind(" "), cardinal.rfind("-"))
    prefix = cardinal[: sep_idx + 1] if sep_idx >= 0 else ""
    last = cardinal[sep_idx + 1 :] if sep_idx >= 0 else cardinal
    if last in _ORDINAL_IRREGULAR:
        ord_last = _ORDINAL_IRREGULAR[last]
    elif last.endswith("y"):
        ord_last = f"{last[:-1]}ieth"
    else:
        ord_last = f"{last}th"
    return f"{prefix}{ord_last}"


def _format_number_match(match: re.Match[str]) -> str:
    if (pct := match.group("pct")) is not None:
        words = _cardinal_or_decimal_to_words(pct)
        return f"{words} percent" if words is not None else match.group(0)
    if (ord_num := match.group("ord")) is not None:
        val = int(ord_num.replace(",", ""))
        if val >= _NUMBER_LIMIT or not _valid_ordinal_suffix(val, match.group("ord_suffix")):
            return match.group(0)
        return _ordinal_to_words(val)
    if (dec := match.group("dec")) is not None:
        words = _cardinal_or_decimal_to_words(dec)
        return words if words is not None else match.group(0)
    raw_int = match.group("int")
    words = _cardinal_or_decimal_to_words(raw_int)
    return words if words is not None else raw_int


_PAREN_OR_BRACKET_RE = re.compile(r"\([^()]+\)|\[[^\[\]]+\]")
_CLAUSE_SPLIT_RE = re.compile(r";\s*|,\s+(?=(?:(?:[1-3]|I{1,3})\s+)?[A-Z]|pp?\.|cf\.|see\b)")
_CITATION_INTRO_RE = re.compile(
    r"^(?:cf\.|see(?:\s+also)?|e\.g\.,?|i\.e\.,?|compare|comp\.?|also|viz\.?)\s+",
    re.IGNORECASE,
)
_PAGE_CLAUSE_RE = re.compile(
    r"^pp?\.\s*\d+(?:\s*[-–—]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–—]\s*\d+)?)*"
    r"(?:\s*ff?\.?)?(?:\s*,?\s*nn?\.\s*\d+(?:\s*[-–—]\s*\d+)?)?$"
)
_VERSE_REF_BODY = (
    r"\d{1,3}:\d{1,3}[a-f]?(?:\s*[-–—]\s*(?:\d{1,3}:)?\d{1,3}[a-f]?)?"
    r"(?:\s*,\s*(?:\d{1,3}:)?\d{1,3}[a-f]?(?:\s*[-–—]\s*(?:\d{1,3}:)?\d{1,3}[a-f]?)?)*"
    r"(?:\s*ff?\.?)?"
)
_SCRIPTURE_CLAUSE_RE = re.compile(
    rf"^(?:(?P<num>[1-3]|I{{1,3}})\s+)?"
    rf"(?P<book>Song\s+of\s+(?:Solomon|Songs|Sol\.?)|[A-Z][a-zA-Z]+\.?)\s+"
    rf"(?P<ref>{_VERSE_REF_BODY})$"
)
_VERSE_ONLY_RE = re.compile(rf"^{_VERSE_REF_BODY}$")

_NUMBERED_BIBLE_BOOKS = frozenset(
    """
    samuel sam sa sm kings kgs ki kg chronicles chron chr ch corinthians cor co
    thessalonians thess thes th timothy tim ti tm peter pet pe pt john joh jn jhn
    maccabees macc mac esdras esd
    """.split()
)
_BIBLE_BOOKS = (
    _NUMBERED_BIBLE_BOOKS
    | frozenset(
        """
    genesis gen ge gn exodus exod ex leviticus lev lv numbers num nm nb
    deuteronomy deut deu dt joshua josh jos jsh judges judg jdg jg jdgs ruth rth
    ezra ezr nehemiah neh esther esth est job jb psalms psalm ps psa pss psm
    proverbs prov pro prv ecclesiastes eccles eccl ecc qoh qoheleth song sos
    canticles cant isaiah isa jeremiah jer jr lamentations lam ezekiel ezek eze ezk
    daniel dan dn hosea hos joel jl joe amos obadiah obad ob jonah jon jnh
    micah mic mc nahum nah habakkuk hab hb zephaniah zeph zep zp haggai hag hg
    zechariah zech zec zc malachi mal ml matthew matt mat mt mark mrk mk mr
    luke luk lk acts ac romans rom rm galatians gal ga ephesians eph
    philippians phil php pp colossians col titus tit philemon philem phlm phm pm
    hebrews heb james jas jm jude jud revelation revelations rev apocalypse apoc
    tobit tob judith jdt wisdom wis wisd sirach sir ecclesiasticus ecclus baruch bar
    """.split()
    )
    | {"song of solomon", "song of songs", "song of sol"}
)


def _is_citation_span(inner: str) -> bool:
    clauses = [part.strip() for part in _CLAUSE_SPLIT_RE.split(inner.strip())]
    if not clauses or any(not clause for clause in clauses):
        return False

    has_book_context = False
    for raw_clause in clauses:
        clause = _CITATION_INTRO_RE.sub("", raw_clause).strip()
        if _PAGE_CLAUSE_RE.match(clause):
            has_book_context = False
            continue
        scripture_match = _SCRIPTURE_CLAUSE_RE.match(clause)
        if scripture_match:
            book_norm = " ".join(scripture_match.group("book").replace(".", "").lower().split())
            if book_norm not in _BIBLE_BOOKS:
                return False
            if scripture_match.group("num") and book_norm not in _NUMBERED_BIBLE_BOOKS:
                return False
            has_book_context = True
            continue
        if has_book_context and _VERSE_ONLY_RE.match(clause):
            continue
        return False
    return True


def _strip_citations(text: str) -> str:
    return _PAREN_OR_BRACKET_RE.sub(
        lambda m: "" if _is_citation_span(m.group(0)[1:-1]) else m.group(0),
        text,
    )


def _is_english_language(language: str | None) -> bool:
    if language is None:
        return True
    normalized = language.strip().lower()
    if not normalized:
        return True
    return re.split(r"[-_]", normalized, maxsplit=1)[0] == "en"


def sanitize_for_speech(text: str, language: str | None = None) -> str:
    """Normalize text for TTS synthesis by stripping annotations and formatting numbers."""
    cleaned = _DIVIDER_LINE_RE.sub("", text)
    cleaned = _ASTERISK_DIVIDER_RE.sub(" ", cleaned)
    cleaned = _EDGE_DASH_DIVIDER_RE.sub("", cleaned)
    cleaned = _INLINE_FOOTNOTE_RE.sub("", cleaned)
    cleaned = _SUPERSCRIPT_RE.sub("", cleaned)
    cleaned = _FOOTNOTE_SYMBOL_RE.sub("", cleaned)
    cleaned = _CHAPTER_NAV_PAREN_RE.sub("", cleaned)
    cleaned = _GLUED_VERSE_RE.sub("", cleaned)
    cleaned = _strip_citations(cleaned)
    cleaned = _EMPTY_BRACKETS_RE.sub("", cleaned)
    if _is_english_language(language):
        cleaned = _NUMBER_TOKEN_RE.sub(_format_number_match, cleaned)
    cleaned = " ".join(cleaned.split())
    cleaned = _SPACE_BEFORE_PUNCT_RE.sub(r"\1", cleaned)
    if not any(ch.isalnum() for ch in cleaned):
        return ""
    return cleaned
