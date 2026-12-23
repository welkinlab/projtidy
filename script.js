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

  // 1-Minute Film Overlay Controls
  const filmPlayer = document.getElementById("film-player");
  const filmOverlay = document.getElementById("film-play-overlay");

  if (filmPlayer && filmOverlay) {
    const syncOverlay = () => {
      const shouldHide = !filmPlayer.paused || filmPlayer.currentTime > 0;
      filmOverlay.classList.toggle("is-hidden", shouldHide);
    };

    filmOverlay.addEventListener("click", () => {
      const playPromise = filmPlayer.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // Playback may be blocked; native controls remain accessible
        });
      }
    });

    filmPlayer.addEventListener("play", syncOverlay);
    filmPlayer.addEventListener("playing", syncOverlay);
    filmPlayer.addEventListener("ended", () => {
      filmOverlay.classList.remove("is-hidden");
    });
    filmPlayer.addEventListener("pause", () => {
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
