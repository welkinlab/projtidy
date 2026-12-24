(() => {
  "use strict";

  const TITLES = {
    zh: "ProjTidy — AI 项目的本地大本营｜找得到、看得懂、接得上",
    en: "ProjTidy — Local Basecamp for AI Projects | Find. Understand. Resume.",
  };

  let currentLang = "zh";
  try {
    const saved = window.localStorage.getItem("projtidy_lang");
    if (saved === "zh" || saved === "en") {
      currentLang = saved;
    }
  } catch {
    // Ignore storage access restrictions
  }

  const langToggle = document.getElementById("lang-toggle");
  const copyBtn = document.getElementById("copy-xattr-btn");
  let copyTimer = null;

  function applyLanguage(lang) {
    currentLang = lang === "en" ? "en" : "zh";
    document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN";
    document.title = TITLES[currentLang];

    const nodes = document.querySelectorAll("[data-zh][data-en]");
    nodes.forEach((el) => {
      const value = el.getAttribute(currentLang === "en" ? "data-en" : "data-zh");
      if (value !== null) {
        el.textContent = value;
      }
    });

    if (langToggle) {
      langToggle.textContent = currentLang === "en" ? "中文" : "EN";
      langToggle.setAttribute(
        "aria-label",
        currentLang === "en" ? "切换到中文" : "Switch to English"
      );
    }

    try {
      window.localStorage.setItem("projtidy_lang", currentLang);
    } catch {
      // Ignore storage access restrictions
    }
  }

  if (langToggle) {
    langToggle.addEventListener("click", () => {
      applyLanguage(currentLang === "zh" ? "en" : "zh");
    });
  }

  // 1-Minute Film Staged Preloading & Overlay Controls
  const filmPlayer = document.getElementById("film-player");
  const filmOverlay = document.getElementById("film-play-overlay");

  if (filmPlayer && filmOverlay) {
    const sourceEl = filmPlayer.querySelector("source");
    const originalVideoSrc = sourceEl
      ? sourceEl.getAttribute("src")
      : filmPlayer.getAttribute("src");
    const filmSection = document.getElementById("film");

    let preloadState = "idle"; // idle | loading | ready | aborted | failed
    let preloadController = null;
    let blobUrl = null;
    let userPlayRequested = false;

    const shouldSkipAggressivePreload = () => {
      const conn =
        navigator.connection ||
        navigator.mozConnection ||
        navigator.webkitConnection;
      if (!conn) return false;
      return Boolean(
        conn.saveData ||
          conn.effectiveType === "slow-2g" ||
          conn.effectiveType === "2g"
      );
    };

    const canFetchSameOrigin = () =>
      window.location.protocol === "http:" ||
      window.location.protocol === "https:";

    const syncOverlay = () => {
      const isPlaying = !filmPlayer.paused && !filmPlayer.ended;
      const isWaitingForFirstFrame =
        userPlayRequested && filmPlayer.readyState < 3 && !filmPlayer.ended;

      filmOverlay.classList.toggle("is-loading", isWaitingForFirstFrame);
      filmOverlay.classList.toggle(
        "is-hidden",
        !isWaitingForFirstFrame && (isPlaying || filmPlayer.currentTime > 0)
      );
    };

    const abortBackgroundPreload = () => {
      if (preloadState === "loading" && preloadController) {
        preloadState = "aborted";
        preloadController.abort();
        preloadController = null;
      }
    };

    const fallbackToNativePreload = () => {
      if (filmPlayer.preload !== "auto") {
        filmPlayer.preload = "auto";
      }
    };

    const swapToBlobIfIdle = (url) => {
      if (!filmPlayer.paused || filmPlayer.currentTime > 0 || userPlayRequested) {
        URL.revokeObjectURL(url);
        return;
      }

      blobUrl = url;
      filmPlayer.preload = "auto";
      filmPlayer.src = blobUrl;
      filmPlayer.load();
    };

    const startVideoPreload = () => {
      if (preloadState !== "idle" || !originalVideoSrc) return;
      if (!filmPlayer.paused || filmPlayer.currentTime > 0 || userPlayRequested) {
        return;
      }
      if (shouldSkipAggressivePreload()) return;

      if (
        !canFetchSameOrigin() ||
        typeof window.fetch !== "function" ||
        typeof URL.createObjectURL !== "function"
      ) {
        preloadState = "failed";
        fallbackToNativePreload();
        return;
      }

      preloadState = "loading";
      preloadController =
        typeof AbortController === "function" ? new AbortController() : null;

      window
        .fetch(originalVideoSrc, {
          signal: preloadController ? preloadController.signal : undefined,
          credentials: "same-origin",
        })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          return response.blob();
        })
        .then((rawBlob) => {
          if (preloadState !== "loading") return;
          preloadState = "ready";
          preloadController = null;
          const typedBlob =
            rawBlob.type === "video/mp4"
              ? rawBlob
              : new Blob([rawBlob], { type: "video/mp4" });
          swapToBlobIfIdle(URL.createObjectURL(typedBlob));
        })
        .catch((err) => {
          preloadController = null;
          if (err && err.name === "AbortError") {
            return;
          }
          preloadState = "failed";
          fallbackToNativePreload();
        });
    };

    // Defensive fallback if any browser fails to decode a blob: video source
    filmPlayer.addEventListener("error", () => {
      if (blobUrl && filmPlayer.src === blobUrl && originalVideoSrc) {
        const failedUrl = blobUrl;
        blobUrl = null;
        filmPlayer.removeAttribute("src");
        filmPlayer.preload = "auto";
        filmPlayer.load();
        URL.revokeObjectURL(failedUrl);
      }
    });

    // Stage 1: Warm full video in background after hero/page initial load finishes
    const scheduleIdlePreload = () => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(startVideoPreload, { timeout: 1500 });
      } else {
        window.setTimeout(startVideoPreload, 400);
      }
    };

    if (document.readyState === "complete") {
      scheduleIdlePreload();
    } else {
      window.addEventListener("load", scheduleIdlePreload, { once: true });
    }

    // Stage 2: Start immediately if the user scrolls near the film section
    if (filmSection && typeof window.IntersectionObserver === "function") {
      const filmObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            startVideoPreload();
            filmObserver.disconnect();
          }
        },
        { rootMargin: "600px 0px" }
      );
      filmObserver.observe(filmSection);
    }

    // Stage 3: Start immediately on intent signals (hover/focus/click "#film" links)
    const filmAnchors = document.querySelectorAll('a[href="#film"]');
    filmAnchors.forEach((anchor) => {
      anchor.addEventListener("pointerenter", startVideoPreload, { once: true });
      anchor.addEventListener("focus", startVideoPreload, { once: true });
      anchor.addEventListener("click", startVideoPreload, { once: true });
    });

    // If user starts playback or seeks before background preload completes,
    // abort background fetch so 100% of bandwidth serves the active stream.
    const handlePlayIntent = () => {
      userPlayRequested = true;
      abortBackgroundPreload();
      if (!blobUrl) {
        fallbackToNativePreload();
      }
      syncOverlay();
    };

    filmOverlay.addEventListener("click", () => {
      handlePlayIntent();
      const playPromise = filmPlayer.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          userPlayRequested = false;
          syncOverlay();
        });
      }
    });

    filmPlayer.addEventListener("play", handlePlayIntent);
    filmPlayer.addEventListener("seeking", abortBackgroundPreload);
    filmPlayer.addEventListener("playing", () => {
      userPlayRequested = false;
      syncOverlay();
    });
    filmPlayer.addEventListener("canplay", syncOverlay);
    filmPlayer.addEventListener("waiting", syncOverlay);
    filmPlayer.addEventListener("ended", () => {
      userPlayRequested = false;
      filmOverlay.classList.remove("is-loading");
      filmOverlay.classList.remove("is-hidden");
    });
    filmPlayer.addEventListener("pause", () => {
      userPlayRequested = false;
      filmOverlay.classList.remove("is-loading");
      if (filmPlayer.currentTime === 0) {
        filmOverlay.classList.remove("is-hidden");
      }
    });
  }

  // Workbench Lightbox
  const workbenchTrigger = document.getElementById("workbench-trigger");
  const lightbox = document.getElementById("lightbox");
  const lightboxClose = document.getElementById("lightbox-close");

  function openLightbox() {
    if (!lightbox) return;
    lightbox.hidden = false;
    document.body.classList.add("lightbox-open");
    if (lightboxClose) lightboxClose.focus();
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    lightbox.hidden = true;
    document.body.classList.remove("lightbox-open");
    if (workbenchTrigger) workbenchTrigger.focus();
  }

  if (workbenchTrigger && lightbox) {
    workbenchTrigger.addEventListener("click", openLightbox);
    if (lightboxClose) {
      lightboxClose.addEventListener("click", closeLightbox);
    }
    lightbox.addEventListener("click", (event) => {
      if (event.target === lightbox) {
        closeLightbox();
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !lightbox.hidden) {
        closeLightbox();
      }
    });
  }

  // One-Click Terminal Command Copy
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const cmd = copyBtn.getAttribute("data-copy") || "xattr -cr /Applications/ProjTidy.app";
      let copied = false;

      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        try {
          await navigator.clipboard.writeText(cmd);
          copied = true;
        } catch {
          copied = false;
        }
      }

      if (!copied) {
        const ta = document.createElement("textarea");
        ta.value = cmd;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          copied = document.execCommand("copy");
        } catch {
          copied = false;
        }
        document.body.removeChild(ta);
      }

      if (copied) {
        if (copyTimer) window.clearTimeout(copyTimer);
        copyBtn.textContent = currentLang === "en" ? "Copied" : "已复制";
        copyTimer = window.setTimeout(() => {
          copyBtn.textContent = copyBtn.getAttribute(currentLang === "en" ? "data-en" : "data-zh") || "Copy";
        }, 1800);
      }
    });
  }

  applyLanguage(currentLang);
})();
