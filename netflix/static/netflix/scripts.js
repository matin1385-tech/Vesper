function toYouTubeEmbedUrl(rawUrl) {
    if (!rawUrl) {
        return "";
    }
    try {
        const parsed = new URL(rawUrl);
        const host = parsed.hostname.replace(/^www\./, "");

        if (host === "youtu.be") {
            const videoId = parsed.pathname.slice(1).split("/")[0];
            return videoId ? `https://www.youtube.com/embed/${videoId}` : rawUrl;
        }

        if (host === "youtube.com" || host === "m.youtube.com") {
            if (parsed.pathname === "/watch") {
                const videoId = parsed.searchParams.get("v");
                return videoId ? `https://www.youtube.com/embed/${videoId}` : rawUrl;
            }
            if (parsed.pathname.startsWith("/shorts/")) {
                const videoId = parsed.pathname.split("/")[2];
                return videoId ? `https://www.youtube.com/embed/${videoId}` : rawUrl;
            }
            if (parsed.pathname.startsWith("/embed/")) {
                return rawUrl;
            }
        }
    } catch {
        return "";
    }
    return rawUrl;
}

document.addEventListener("DOMContentLoaded", () => {
    const trailerModal = document.getElementById("trailerModal");
    const trailerFrame = document.getElementById("trailerFrame");
    const trailerTitle = document.getElementById("trailerTitle");

    if (trailerModal && trailerFrame) {
        trailerModal.addEventListener("show.bs.modal", event => {
            const button = event.relatedTarget;
            if (!button) return;

            const trailerUrl = button.getAttribute("data-trailer");
            const movieTitle = button.getAttribute("data-title");

            const embedUrl = toYouTubeEmbedUrl(trailerUrl);
            if (embedUrl) {
                trailerFrame.src = embedUrl;
            }
            if (movieTitle && trailerTitle) {
                trailerTitle.textContent = `${movieTitle} - Trailer`;
            }
        });

        trailerModal.addEventListener("hidden.bs.modal", () => {
            trailerFrame.src = ""; // Stop video
        });
    }
});
