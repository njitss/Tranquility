from __future__ import annotations

from tranquility_inference.core.text_filter import sanitize_for_speech


def test_strips_inline_footnotes_superscripts_and_symbols() -> None:
    assert sanitize_for_speech("Grace alone [1] is enough.") == "Grace alone is enough."
    assert sanitize_for_speech("First[12], second[a], third[*].") == "First, second, third."
    assert sanitize_for_speech("See note [ 3 ] .") == "See note."
    assert sanitize_for_speech("Light¹² shines† in darkness‡§¶.") == "Light shines in darkness."


def test_strips_decorative_dividers_and_returns_empty_when_unspeakable() -> None:
    assert sanitize_for_speech("* * *") == ""
    assert sanitize_for_speech("***") == ""
    assert sanitize_for_speech("---") == ""
    assert sanitize_for_speech("[12]") == ""
    assert sanitize_for_speech("([1])") == ""
    assert sanitize_for_speech("†‡§") == ""
    assert sanitize_for_speech("* * * Next chapter.") == "Next chapter."
    assert sanitize_for_speech("First part.\n\n* * *\n\nSecond part.") == "First part. Second part."
    assert sanitize_for_speech("He paused --- then spoke.") == "He paused --- then spoke."


def test_strips_scripture_and_page_citations_conservatively() -> None:
    assert sanitize_for_speech("Blessed are the meek (Matthew 5:3-10).") == "Blessed are the meek."
    assert sanitize_for_speech("Love is patient (1 Cor. 13:4–7).") == "Love is patient."
    assert sanitize_for_speech("Creation and hope (cf. Gen. 1:1; Rom. 8:28).") == (
        "Creation and hope."
    )
    assert sanitize_for_speech("The Lord is my shepherd (Ps 23:1).") == "The Lord is my shepherd."
    assert sanitize_for_speech("For God so loved the world [Jn 3:16].") == (
        "For God so loved the world."
    )
    assert sanitize_for_speech("See the preface (p. 42) and index (pp. 12-15).") == (
        "See the preface and index."
    )
    assert sanitize_for_speech("Wait on the Lord (Isa. 40:31; 41:10).") == "Wait on the Lord."
    assert sanitize_for_speech("Rose of Sharon (Song of Sol. 2:1).") == "Rose of Sharon."
    assert sanitize_for_speech("(Matthew 5:3-10)") == ""

    # Preserve clock times, play acts, and normal parenthetical prose
    assert sanitize_for_speech("Meet me at 3:30 pm.") == "Meet me at 3:30 pm."
    assert sanitize_for_speech("The train leaves (3:30 pm) sharp.") == (
        "The train leaves (3:30 pm) sharp."
    )
    assert sanitize_for_speech("We arrived (at 3:30 pm) late.") == "We arrived (at 3:30 pm) late."
    assert sanitize_for_speech("She paused (which was surprising) before speaking.") == (
        "She paused (which was surprising) before speaking."
    )
    assert sanitize_for_speech("Enter Hamlet (Act 2:1) alone.") == "Enter Hamlet (Act 2:1) alone."
    assert sanitize_for_speech("That page (p. 42 was missing) stayed unread.") == (
        "That page (p. forty-two was missing) stayed unread."
    )
    assert sanitize_for_speech("In the afternoon (p.m.) we read.") == (
        "In the afternoon (p.m.) we read."
    )


def test_strips_bible_chapter_navigation_and_glued_verse_numbers() -> None:
    assert sanitize_for_speech("Proverbs 1 (Ch. 2 3 4 5 ... 31)") == "Proverbs one"
    assert sanitize_for_speech("The fear of the Lord. (Home)") == "The fear of the Lord."
    assert sanitize_for_speech("1In the beginning was the word. 2The earth was formless.") == (
        "In the beginning was the word. The earth was formless."
    )
    assert sanitize_for_speech("Proverbs 1 has 19th century notes (1 Cor. 13:4–7).") == (
        "Proverbs one has nineteenth century notes."
    )
    # Preserve ordinary numbers, structured tokens, units, acronyms, and product names
    assert sanitize_for_speech("I love my 3D printer and COVID-19 test.") == (
        "I love my 3D printer and COVID-19 test."
    )
    assert sanitize_for_speech("Meet at 10AM with 2FA and 24FPS on 100MB files.") == (
        "Meet at 10AM with 2FA and 24FPS on 100MB files."
    )
    assert sanitize_for_speech("A 100Days challenge.") == "A 100Days challenge."


def test_pronounces_english_integers_and_preserves_structured_tokens() -> None:
    assert sanitize_for_speech("There are 0 errors and 123 warnings.") == (
        "There are zero errors and one hundred twenty-three warnings."
    )
    assert sanitize_for_speech("It fell to -42 degrees.") == "It fell to minus forty-two degrees."
    assert sanitize_for_speech("He walked 1,234 miles.") == (
        "He walked one thousand two hundred thirty-four miles."
    )
    assert sanitize_for_speech("Up to 999,999,999,999 items.") == (
        "Up to nine hundred ninety-nine billion nine hundred ninety-nine million "
        "nine hundred ninety-nine thousand nine hundred ninety-nine items."
    )
    assert sanitize_for_speech("Limit 1000000000000 unchanged.") == (
        "Limit 1000000000000 unchanged."
    )

    # Structured tokens and non-cardinals stay intact
    assert sanitize_for_speech("Version v1.2.3 at 3:30 pm.") == "Version v1.2.3 at 3:30 pm."
    assert sanitize_for_speech("Call 1-800-555-0199 or ISBN 978-0-306-40615-7.") == (
        "Call 1-800-555-0199 or ISBN 978-0-306-40615-7."
    )
    assert sanitize_for_speech("Agent 007 paid $50 for COVID-19 test.") == (
        "Agent 007 paid $50 for COVID-19 test."
    )


def test_pronounces_english_percentages_ordinals_and_decimals() -> None:
    assert sanitize_for_speech("Growth hit 45% and 12.5%.") == (
        "Growth hit forty-five percent and twelve point five percent."
    )
    assert sanitize_for_speech("Down -5% from 100%.") == (
        "Down minus five percent from one hundred percent."
    )
    assert sanitize_for_speech("1st, 2nd, 3rd, 5th, 12th, 20th, 21st, 101st.") == (
        "first, second, third, fifth, twelfth, twentieth, twenty-first, one hundred first."
    )
    assert sanitize_for_speech("In the 21st-century world.") == "In the twenty-first-century world."
    assert sanitize_for_speech("Keep v1st, 1.2nd, 2st, 11st, foo_1st.") == (
        "Keep v1st, 1.2nd, 2st, 11st, foo_1st."
    )
    assert sanitize_for_speech("Value is 123.45 and 0.05 and -3.14.") == (
        "Value is one hundred twenty-three point four five "
        "and zero point zero five and minus three point one four."
    )
    assert sanitize_for_speech("Pi is 3.14.") == "Pi is three point one four."
    assert sanitize_for_speech("Total 1,234.50 exact.") == (
        "Total one thousand two hundred thirty-four point five zero exact."
    )


def test_gates_english_number_pronunciation_by_language_subtag() -> None:
    sample = "Item 1st rose 45% to 12.5 [1] (p. 42)."
    expected_en = "Item first rose forty-five percent to twelve point five."
    for lang in (None, "en", "EN", "en-US", "en_GB"):
        assert sanitize_for_speech(sample, language=lang) == expected_en

    assert sanitize_for_speech("Er waren 123 mensen en 45% stemde (p. 42) [1].", language="nl") == (
        "Er waren 123 mensen en 45% stemde."
    )
    assert sanitize_for_speech("La 1re fois, 50% et 3.5 [a].", language="fr-FR") == (
        "La 1re fois, 50% et 3.5."
    )
    assert sanitize_for_speech("Nummer 123.", language=None) == "Nummer one hundred twenty-three."
    assert sanitize_for_speech("Nummer 123.", language="de") == "Nummer 123."
