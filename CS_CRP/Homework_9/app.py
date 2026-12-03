"""
Homework 9 + 10 – one Flask server, five pages.

  /                 home page with four buttons
  /game/            Homework 6 game (copied files)
  /portfolio/       Homework 8 portfolio (copied files)
  /api/             Midnight Museum: live data from the Art Institute of Chicago
  /api/data         JSON the /api page asks for (fetched and cached by this server)
  /api/image/<id>   painting image passed through this server (backup route)
  /embedded/        Homework 10 Wokwi project page
"""

import os
import re
import time

import requests
from flask import Flask, Response, abort, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__)


# ---------------------------------------------------------------- pages

def serve(folder, filename="index.html"):
    """Send a file from one of the page folders (safe against ../ tricks)."""
    return send_from_directory(os.path.join(BASE_DIR, folder), filename)


@app.route("/")
def home():
    return serve("home")


@app.route("/home/<path:filename>")
def home_files(filename):
    return serve("home", filename)


# Each page lives at /name/ WITH a trailing slash. Flask automatically
# redirects /game to /game/, so relative paths like "style.css" inside the
# copied Homework 6 and 8 files keep working without any edits.
@app.route("/game/")
@app.route("/game/<path:filename>")
def game(filename="index.html"):
    return serve("game", filename)


@app.route("/portfolio/")
@app.route("/portfolio/<path:filename>")
def portfolio(filename="index.html"):
    return serve("portfolio", filename)


@app.route("/api/")
@app.route("/api/<path:filename>")
def api_page(filename="index.html"):
    return serve("api", filename)


@app.route("/embedded/")
@app.route("/embedded/<path:filename>")
def embedded(filename="index.html"):
    return serve("embedded", filename)


# ---------------------------------------------------------------- live data

AIC_SEARCH_URL = "https://api.artic.edu/api/v1/artworks/search"
AIC_IMAGE_URL = "https://www.artic.edu/iiif/2/{}/full/843,/0/default.jpg"
AIC_FIELDS = "id,title,artist_title,date_display,date_start,image_id,place_of_origin,is_public_domain"
AIC_HEADERS = {"AIC-User-Agent": "Heuser College CS CRP Homework 9 (student project)"}

THEMES = {  # button name -> search words sent to the museum
    "any": "painting",
    "cats": "cat",
    "sea": "sea ship",
    "gardens": "garden flowers",
    "portraits": "portrait",
    "night": "night moon",
}
MIN_YEAR, MAX_YEAR = 1300, 1950   # must match the slider on the /api page
CACHE_SECONDS = 600               # remember answers for 10 minutes
MAX_CACHE_ENTRIES = 100
IMAGE_ID_PATTERN = re.compile(r"^[A-Za-z0-9-]{8,64}$")

_cache = {}  # search words -> (time saved, list of artworks)


def fetch_artworks(search_text):
    """Ask the museum for public-domain artworks and keep only usable ones."""
    params = {
        "q": search_text,
        "query[term][is_public_domain]": "true",
        "fields": AIC_FIELDS,
        "limit": 80,
    }
    resp = requests.get(AIC_SEARCH_URL, params=params, headers=AIC_HEADERS, timeout=10)
    resp.raise_for_status()

    artworks = []
    for item in resp.json().get("data", []):
        year = item.get("date_start")
        image_id = item.get("image_id")
        if not image_id or not item.get("is_public_domain"):
            continue
        if not isinstance(year, int) or not (MIN_YEAR <= year <= MAX_YEAR):
            continue
        artworks.append({
            "id": item["id"],
            "title": item.get("title") or "Untitled",
            "artist": item.get("artist_title") or "Unknown artist",
            "date_display": item.get("date_display") or str(year),
            "year": year,
            "place": item.get("place_of_origin") or "",
            "image": AIC_IMAGE_URL.format(image_id),      # first try: straight from the museum
            "image_proxy": f"/api/image/{image_id}",      # backup: through this server
        })
    return artworks


@app.route("/api/data")
def api_data():
    custom = request.args.get("q", "").strip()[:40]
    theme = request.args.get("theme", "any")
    search_text = custom or THEMES.get(theme, THEMES["any"])
    key = search_text.lower()

    # Bonus: serve a recent answer from memory instead of asking again
    cached = _cache.get(key)
    if cached and time.time() - cached[0] < CACHE_SECONDS:
        return jsonify(source="cache", artworks=cached[1])

    try:
        artworks = fetch_artworks(search_text)
    except (requests.RequestException, ValueError):
        if cached:  # museum is down, but we have an older answer: use it
            return jsonify(source="stale-cache", artworks=cached[1])
        return jsonify(error="The museum's collection is not answering right now. "
                             "Please try again in a moment."), 502

    if len(_cache) >= MAX_CACHE_ENTRIES:
        _cache.clear()
    _cache[key] = (time.time(), artworks)
    return jsonify(source="live", artworks=artworks)


@app.route("/api/image/<image_id>")
def api_image(image_id):
    """Backup: fetch one painting image from the museum and pass it on."""
    if not IMAGE_ID_PATTERN.match(image_id):
        abort(404)
    try:
        resp = requests.get(AIC_IMAGE_URL.format(image_id), headers=AIC_HEADERS, timeout=15)
        resp.raise_for_status()
    except requests.RequestException:
        abort(502)
    out = Response(resp.content, mimetype=resp.headers.get("Content-Type", "image/jpeg"))
    out.headers["Cache-Control"] = "public, max-age=86400"   # browsers keep it for a day
    return out


# ---------------------------------------------------------------- errors

@app.errorhandler(404)
def not_found(error):
    return serve("home", "404.html"), 404


# ---------------------------------------------------------------- start

if __name__ == "__main__":
    # Render gives the port in the PORT variable; 0.0.0.0 = all network addresses
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port)  