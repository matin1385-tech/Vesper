import re
from pymongo.database import Database

from . import config

# Bilingual (English + Persian) mood/genre keywords mapped to target genres & themes
MOOD_PATTERNS: list[tuple[re.Pattern, list[str], str]] = [
    (
        re.compile(r"sci[\s-]?fi|space|future|dream|time|cyber|علمی|تخیلی|فضا|آینده|رویا|زمان|ماتریکس", re.I),
        ["sci-fi", "science fiction", "space", "dream", "future", "time"],
        "mind-bending sci-fi",
    ),
    (
        re.compile(r"mystery|dark|twist|mind|puzzle|noir|معما|رازآلود|تاریک|پیچیده|ذهنی", re.I),
        ["mystery", "thriller", "psychological", "memory", "detective"],
        "dark mystery & twists",
    ),
    (
        re.compile(r"crime|mafia|gangster|heist|mob|جنایی|مافیا|پلیسی|سرقت|خلاف", re.I),
        ["crime", "mafia", "heist", "gangster", "undercover"],
        "gripping crime",
    ),
    (
        re.compile(r"action|exciting|hero|batman|fight|war|اکشن|هیجان|جنگی|قهرمان|مبارزه", re.I),
        ["action", "war", "superhero", "adventure", "thriller"],
        "high-stakes action",
    ),
    (
        re.compile(r"comedy|funny|laugh|calm|light|sitcom|کمدی|خنده|شاد|آروم|آرام|سبک|دوستانه", re.I),
        ["comedy", "sitcom", "friends", "office"],
        "lighthearted comedy",
    ),
    (
        re.compile(r"drama|sad|emotional|deep|bio|history|درام|غمگین|احساسی|عمیق|تاریخی|بیوگرافی", re.I),
        ["drama", "biography", "history", "war"],
        "rich drama",
    ),
    (
        re.compile(r"thrill|scary|tense|suspense|ترسناک|دلهره|تنش|هیجانی", re.I),
        ["thriller", "mystery", "suspense", "psychological"],
        "edge-of-your-seat thriller",
    ),
    (
        re.compile(r"series|show|tv|سریال", re.I),
        ["breaking bad", "friends", "the office", "series", "comedy", "crime"],
        "binge-worthy series",
    ),
]


def recommend_movies(db: Database, raw_query: str, limit: int = 3) -> dict:
    query = raw_query.strip()
    q_lower = query.lower()
    is_persian = bool(re.search(r"[\u0600-\u06FF]", query))

    matched_terms: set[str] = set()
    matched_labels: list[str] = []
    for pattern, terms, label in MOOD_PATTERNS:
        if pattern.search(query):
            matched_terms.update(terms)
            matched_labels.append(label)

    # Also extract direct query words (3+ chars) for title/actor/director/year matching
    tokens = [tok for tok in re.findall(r"[\w\u0600-\u06FF]{2,}", q_lower) if len(tok) >= 3]

    movies = list(db["movies"].find({}))
    scored: list[tuple[float, dict, str]] = []

    for m in movies:
        title_l = m.get("title", "").lower()
        genre_l = m.get("genre", "").lower()
        desc_l = m.get("description", "").lower()
        year_s = str(m.get("year", ""))
        actors_l = " ".join(m.get("actors", [])).lower()
        directors_l = " ".join(m.get("directors", [])).lower()
        haystack = f"{title_l} {genre_l} {desc_l} {year_s} {actors_l} {directors_l}"

        score = 0.0
        reasons: list[str] = []

        # Direct token matches
        for tok in tokens:
            if tok in title_l:
                score += 6.0
                reasons.append("title match")
            elif tok in directors_l:
                score += 5.0
                reasons.append("director match")
            elif tok in actors_l:
                score += 4.5
                reasons.append("cast match")
            elif tok in genre_l:
                score += 4.0
                reasons.append(m.get("genre", ""))
            elif tok in desc_l or tok == year_s:
                score += 2.0

        # Mood / bilingual theme matches
        for term in matched_terms:
            if term in genre_l:
                score += 4.0
            elif term in title_l:
                score += 3.5
            elif term in desc_l:
                score += 1.8

        if score > 0:
            rating = float(m.get("imdb_rating") or 7.0)
            score += rating * 0.15
            reason_text = matched_labels[0] if matched_labels else (reasons[0] if reasons else m.get("genre", ""))
            scored.append((score, m, reason_text))

    scored.sort(key=lambda item: item[0], reverse=True)
    top = scored[:limit]

    if not top:
        if is_persian:
            reply = "هنوز دقیقاً هم‌خوانی پیدا نکردم؛ مثلاً یک حال‌وهوا یا ژانر بگو مثل معمایی، علمی‌تخیلی، جنایی، کمدی، درام یا نام یک کارگردان مثل Nolan."
        else:
            reply = "I couldn't match that yet. Try a mood, genre, or director like sci-fi, mystery, crime, comedy, drama, or Nolan."
        return {"reply": reply, "movies": []}

    items = [
        {
            "id": str(m["_id"]),
            "title": m["title"],
            "year": m["year"],
            "genre": m["genre"],
            "imdb_rating": m.get("imdb_rating"),
            "poster_url": config.poster_url(m.get("poster_key")),
            "reason": reason,
        }
        for _, m, reason in top
    ]

    if is_persian:
        reply = "این فیلم‌ها می‌تونن دقیقاً همون چیزی باشن که دنبالشی:"
    else:
        reply = "You might like these after dusk:"

    return {"reply": reply, "movies": items}
