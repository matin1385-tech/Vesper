import asyncio
import json
import math
import re
from collections import Counter
from typing import AsyncIterator

import httpx
from pymongo.database import Database

from . import config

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
        re.compile(r"series|show|tv|episode|season|سریال|فصل", re.I),
        ["series", "breaking bad", "friends", "the office"],
        "binge-worthy series",
    ),
]


def _tokenize(text: str) -> list[str]:
    return [t for t in re.findall(r"[\w\u0600-\u06FF]{2,}", text.lower()) if len(t) >= 2]


def semantic_retrieve(db: Database, raw_query: str, limit: int = 3) -> tuple[list[dict], bool, str]:
    query = raw_query.strip()
    is_persian = bool(re.search(r"[\u0600-\u06FF]", query))
    q_tokens = _tokenize(query)

    expanded_terms: set[str] = set(q_tokens)
    matched_labels: list[str] = []
    for pat, terms, label in MOOD_PATTERNS:
        if pat.search(query):
            expanded_terms.update(terms)
            matched_labels.append(label)

    movies = list(db["movies"].find({}))
    if not movies:
        return [], is_persian, ""

    # Lightweight TF-IDF cosine similarity over catalog documents
    doc_tokens_list = []
    df: Counter = Counter()
    for m in movies:
        text = " ".join(
            [
                m.get("title", ""),
                m.get("title", ""),
                m.get("media_type", ""),
                " ".join(m.get("genres", [])),
                " ".join(m.get("genres", [])),
                m.get("description", ""),
                " ".join(m.get("actors", [])),
                " ".join(m.get("directors", [])),
                str(m.get("release_year", "")),
            ]
        )
        toks = _tokenize(text)
        doc_tokens_list.append(toks)
        df.update(set(toks))

    n_docs = len(movies)
    q_vec = Counter(expanded_terms)

    scored: list[tuple[float, dict]] = []
    for m, toks in zip(movies, doc_tokens_list):
        tf = Counter(toks)
        dot = 0.0
        norm_d = 0.0
        for tok, cnt in tf.items():
            idf = math.log((n_docs + 1) / (df[tok] + 1)) + 1.0
            w = cnt * idf
            norm_d += w * w
            if tok in q_vec:
                dot += w * q_vec[tok] * idf

        # Direct substring bonus for genres / titles / directors
        bonus = 0.0
        title_l = m.get("title", "").lower()
        genres_l = " ".join(m.get("genres", [])).lower()
        directors_l = " ".join(m.get("directors", [])).lower()
        for term in expanded_terms:
            if term in title_l:
                bonus += 2.5
            if term in genres_l:
                bonus += 2.0
            if term in directors_l:
                bonus += 2.2
        if "series" in expanded_terms and m.get("media_type") == "series":
            bonus += 3.0

        sim = (dot / (math.sqrt(norm_d) + 1e-6)) + bonus
        if sim > 0.2:
            sim += float(m.get("rating") or 7.0) * 0.08
            scored.append((sim, m))

    scored.sort(key=lambda x: x[0], reverse=True)
    top = [
        {
            "id": str(m["_id"]),
            "slug": m["slug"],
            "title": m["title"],
            "media_type": m.get("media_type", "movie"),
            "release_year": m["release_year"],
            "genres": m.get("genres", []),
            "rating": m.get("rating"),
            "poster_url": config.public_asset_url(m.get("poster_key")),
        }
        for _, m in scored[:limit]
    ]
    theme = matched_labels[0] if matched_labels else ""
    return top, is_persian, theme


async def stream_assistant_sse(db: Database, query: str) -> AsyncIterator[str]:
    """Yields SSE events: token chunks followed by recommended movie cards and done signal."""
    movies, is_persian, theme = semantic_retrieve(db, query, limit=3)

    # Optional external LLM if configured via LLM_API_URL + LLM_API_KEY
    if config.LLM_API_URL and config.LLM_API_KEY:
        try:
            catalog_ctx = ", ".join(f"{m['title']} ({m['release_year']}, {'/'.join(m['genres'])})" for m in movies)
            async with httpx.AsyncClient(timeout=30.0) as client:
                async with client.stream(
                    "POST",
                    config.LLM_API_URL,
                    headers={"Authorization": f"Bearer {config.LLM_API_KEY}"},
                    json={
                        "model": config.LLM_MODEL,
                        "stream": True,
                        "messages": [
                            {
                                "role": "system",
                                "content": (
                                    "You are Vesper's concise cinema curator. Recommend from these matching "
                                    f"titles in 2 short sentences: {catalog_ctx or 'general catalog'}."
                                ),
                            },
                            {"role": "user", "content": query},
                        ],
                    },
                ) as resp:
                    async for line in resp.aiter_lines():
                        if not line.startswith("data: ") or line == "data: [DONE]":
                            continue
                        chunk = json.loads(line[6:])
                        delta = chunk["choices"][0]["delta"].get("content", "")
                        if delta:
                            yield f"event: token\ndata: {json.dumps({'text': delta})}\n\n"
            yield f"event: movies\ndata: {json.dumps({'movies': movies})}\n\n"
            yield "event: done\ndata: {}\n\n"
            return
        except Exception:
            pass

    if not movies:
        reply = (
            "هنوز عنوان دقیقی پیدا نکردم؛ مثلاً یک حال‌وهوا یا ژانر بگو مثل علمی‌تخیلی، معمایی، جنایی، سریال یا نام کارگردان مثل Nolan."
            if is_persian
            else "I couldn't find an exact match yet. Try a mood, genre, or director like sci-fi, dark thriller, series, comedy, or Christopher Nolan."
        )
    else:
        if is_persian:
            reply = "برای امشب بعد از غروب، این عناوین دقیقاً با حال‌وهوای درخواستت هماهنگ‌اند:"
        elif theme:
            reply = f"For {theme} after dusk, these titles from our screening room fit right in:"
        else:
            reply = "Here are the closest picks from Vesper's catalog for tonight:"

    # Stream tokens smoothly so the UI renders progressive replies
    for word in reply.split(" "):
        yield f"event: token\ndata: {json.dumps({'text': word + ' '})}\n\n"
        await asyncio.sleep(0.025)

    yield f"event: movies\ndata: {json.dumps({'movies': movies})}\n\n"
    yield "event: done\ndata: {}\n\n"
