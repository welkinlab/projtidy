(() => {
  "use strict";

  const TITLES = {
    zh: "ProjTidy — AI 项目的本地大本营｜找得到、看得懂、接得上",
    en: "ProjTidy — Local Basecamp for AI Projects | Find. Understand. Resume.",
  };

  const AGENT_PROMPTS = {
    en: `Install ProjTidy (https://github.com/welkinlab/projtidy) on my Mac:
1. Check my macOS architecture (arm64 -> aarch64, x86_64 -> x64). If not macOS, stop and let me know.
2. Query the latest GitHub Release (welkinlab/projtidy). If a matching .dmg exists, download it with SHA256SUMS.txt to a temp folder, verify the SHA-256 checksum first, mount the DMG, copy ProjTidy.app to /Applications, detach the DMG, and clear the ad-hoc Gatekeeper quarantine flag with \`xattr -cr /Applications/ProjTidy.app\`.
3. If no prebuilt .dmg matches my Mac architecture yet, ask if I want to build locally from source (\`git clone\`, \`pnpm install\`, \`pnpm tauri build --bundles app\`) and install to /Applications.
4. Clean up temp files, verify ProjTidy.app is installed, and launch it.`,
    zh: `请帮我在本机 Mac 上安装 ProjTidy（https://github.com/welkinlab/projtidy）：
1. 先检查当前系统与芯片架构（macOS arm64 对应 aarch64，x86_64 对应 x64）；若非 macOS 则停止并告知我。
2. 查询 welkinlab/projtidy 的最新 GitHub Release：若有对应架构的 .dmg，将其与 SHA256SUMS.txt 下载到临时目录，先完成 SHA-256 校验，再挂载 DMG 并将 ProjTidy.app 复制到 /Applications，卸载镜像后执行 \`xattr -cr /Applications/ProjTidy.app\` 清除开源自签名隔离属性。
3. 若当前 Release 暂无匹配我本机架构的预编译 DMG，先询问我是否改为本地源码编译安装（git clone + pnpm install + pnpm tauri build --bundles app）。
4. 清理临时文件，确认安装完成后帮我启动 ProjTidy。`,
  };

  const defaultDocLang =
    document.documentElement.dataset.defaultLang === "zh" ? "zh" : "en";

  function isCrawler() {
    const ua =
      typeof navigator !== "undefined" && typeof navigator.userAgent === "string"
        ? navigator.userAgent
        : "";
    return /bot|crawl|spider|slurp|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegrambot/i.test(
      ua
    );
  }

  function detectBrowserLanguage() {
    const raw =
      (typeof navigator !== "undefined" &&
        Array.isArray(navigator.languages) &&
        navigator.languages[0]) ||
      (typeof navigator !== "undefined" && navigator.language) ||
      "";
    return String(raw).toLowerCase().startsWith("zh") ? "zh" : "en";
  }

  function resolveInitialLanguage() {
    try {
      const urlLang = new URLSearchParams(window.location.search).get("lang");
      if (urlLang === "en" || urlLang === "zh") {
        return urlLang;
      }
    } catch {
      // Ignore URL parsing errors
    }

    if (defaultDocLang === "zh") {
      return "zh";
    }

    try {
      const saved = window.localStorage.getItem("projtidy_lang");
      if (saved === "en" || saved === "zh") {
        return saved;
      }
    } catch {
      // Ignore storage access restrictions
    }

    if (!isCrawler()) {
      return detectBrowserLanguage();
    }

    return "en";
  }

  let currentLang = resolveInitialLanguage();

  const reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const prefersReducedMotion = () =>
    Boolean(reducedMotionQuery && reducedMotionQuery.matches);

  const langToggle = document.getElementById("lang-toggle");
  const copyBtn = document.getElementById("copy-xattr-btn");
  const copyAgentPromptBtn = document.getElementById("copy-agent-prompt-btn");
  const agentInstallPrompt = document.getElementById("agent-install-prompt");
  const mainEl = document.querySelector("main");
  const navEl = document.querySelector(".site-nav");
  const filmPlayer = document.getElementById("film-player");
  const filmTrackEn = document.getElementById("film-track-en");
  const filmOverlay = document.getElementById("film-play-overlay");
  let copyTimer = null;
  let agentPromptCopyTimer = null;
  let resetFilmPreloadForNewSource = null;
  let scheduleFilmPreload = null;

  function triggerLangMicroFade() {
    if (prefersReducedMotion()) return;
    [mainEl, navEl].forEach((el) => {
      if (!el) return;
      el.classList.remove("is-lang-fading");
      void el.offsetWidth;
      el.classList.add("is-lang-fading");
    });
  }

  [mainEl, navEl].forEach((el) => {
    if (!el) return;
    el.addEventListener("animationend", () => {
      el.classList.remove("is-lang-fading");
    });
  });

  function syncSubtitleTrack() {
    if (!filmPlayer) return;

    if (filmTrackEn) {
      filmTrackEn.removeAttribute("default");
    }

    const applyMode = () => {
      try {
        if (filmTrackEn && filmTrackEn.track) {
          filmTrackEn.track.mode = "disabled";
        }
        const tracks = filmPlayer.textTracks;
        if (tracks && tracks.length > 0) {
          for (let i = 0; i < tracks.length; i += 1) {
            tracks[i].mode = "disabled";
          }
        }
      } catch {
        // Ignore browser media track timing quirks
      }
    };

    applyMode();
    if (filmPlayer.readyState < 1) {
      filmPlayer.addEventListener("loadedmetadata", applyMode, { once: true });
    }
    if (filmTrackEn) {
      filmTrackEn.addEventListener("load", applyMode, { once: true });
    }
  }

  function syncFilmMedia(lang) {
    if (!filmPlayer) return;

    const targetPoster = filmPlayer.getAttribute(
      lang === "en" ? "data-poster-en" : "data-poster-zh"
    );
    if (targetPoster && filmPlayer.getAttribute("poster") !== targetPoster) {
      filmPlayer.poster = targetPoster;
    }

    const sourceEl = filmPlayer.querySelector("source");
    const targetSrc = filmPlayer.getAttribute(
      lang === "en" ? "data-src-en" : "data-src-zh"
    );

    if (sourceEl && targetSrc && sourceEl.getAttribute("src") !== targetSrc) {
      if (!filmPlayer.paused) {
        filmPlayer.pause();
      }
      if (typeof resetFilmPreloadForNewSource === "function") {
        resetFilmPreloadForNewSource();
      }
      sourceEl.setAttribute("src", targetSrc);
      filmPlayer.removeAttribute("src");
      try {
        filmPlayer.currentTime = 0;
      } catch {
        // Ignore currentTime reset before metadata is loaded
      }
      if (filmOverlay) {
        filmOverlay.classList.remove("is-loading", "is-hidden");
      }
      filmPlayer.load();
      if (typeof scheduleFilmPreload === "function") {
        scheduleFilmPreload();
      }
    }

    syncSubtitleTrack();
  }

  function applyLanguage(lang, options = {}) {
    const animate = Boolean(options.animate);
    const persist = Boolean(options.persist);
    currentLang = lang === "en" ? "en" : "zh";
    document.documentElement.lang = currentLang === "en" ? "en" : "zh-CN";
    document.title = TITLES[currentLang];

    const nodes = document.querySelectorAll("[data-zh][data-en]");
    nodes.forEach((el) => {
      if (
        (el === copyBtn && copyBtn.classList.contains("is-copied")) ||
        (el === copyAgentPromptBtn &&
          copyAgentPromptBtn.classList.contains("is-copied"))
      ) {
        el.textContent = currentLang === "en" ? "Copied" : "已复制";
        return;
      }
      const value = el.getAttribute(currentLang === "en" ? "data-en" : "data-zh");
      if (value !== null) {
        el.textContent = value;
      }
    });

    if (agentInstallPrompt) {
      const codeEl = agentInstallPrompt.querySelector("code") || agentInstallPrompt;
      codeEl.textContent = AGENT_PROMPTS[currentLang];
    }

    const localizedImages = document.querySelectorAll(
      "img[data-src-en][data-src-zh]"
    );
    localizedImages.forEach((img) => {
      const nextSrc = img.getAttribute(
        currentLang === "en" ? "data-src-en" : "data-src-zh"
      );
      if (nextSrc && img.getAttribute("src") !== nextSrc) {
        img.setAttribute("src", nextSrc);
      }
      const nextWidth = img.getAttribute(
        currentLang === "en" ? "data-width-en" : "data-width-zh"
      );
      const nextHeight = img.getAttribute(
        currentLang === "en" ? "data-height-en" : "data-height-zh"
      );
      if (nextWidth) img.setAttribute("width", nextWidth);
      if (nextHeight) img.setAttribute("height", nextHeight);
    });

    const localizedAlts = document.querySelectorAll("[data-alt-en][data-alt-zh]");
    localizedAlts.forEach((el) => {
      const nextAlt = el.getAttribute(
        currentLang === "en" ? "data-alt-en" : "data-alt-zh"
      );
      if (nextAlt !== null) {
        el.setAttribute("alt", nextAlt);
      }
    });

    syncFilmMedia(currentLang);

    if (langToggle) {
      langToggle.textContent = currentLang === "en" ? "中文" : "EN";
      langToggle.setAttribute(
        "aria-label",
        currentLang === "en" ? "切换到中文" : "Switch to English"
      );
    }

    if (animate) {
      triggerLangMicroFade();
    }

    if (persist) {
      try {
        window.localStorage.setItem("projtidy_lang", currentLang);
      } catch {
        // Ignore storage access restrictions
      }
    }
  }

  if (langToggle) {
    langToggle.addEventListener("click", () => {
      applyLanguage(currentLang === "zh" ? "en" : "zh", {
        animate: true,
        persist: true,
      });
    });
  }

  // Navbar Scrolled Elevation Polish
  const siteHeader = document.querySelector(".site-header");
  if (siteHeader) {
    let headerTicking = false;
    const syncHeaderScroll = () => {
      headerTicking = false;
      siteHeader.classList.toggle("is-scrolled", window.scrollY > 8);
    };
    const onHeaderScroll = () => {
      if (!headerTicking) {
        headerTicking = true;
        window.requestAnimationFrame(syncHeaderScroll);
      }
    };
    syncHeaderScroll();
    window.addEventListener("scroll", onHeaderScroll, { passive: true });
  }

  // Progressive Scroll-Triggered Crisp Reveals (Once-Only)
  const revealNodes = Array.from(document.querySelectorAll("[data-reveal]"));
  if (
    revealNodes.length > 0 &&
    typeof window.IntersectionObserver === "function" &&
    !prefersReducedMotion()
  ) {
    document.documentElement.classList.add("js-motion");

    const markRevealDone = (el) => {
      if (el.classList.contains("is-reveal-done")) return;
      const computed = window.getComputedStyle(el);
      const delayMs = parseFloat(computed.transitionDelay) * 1000 || 0;
      const settleMs = Math.max(600, Math.round(delayMs + 600));
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        el.classList.add("is-reveal-done");
      };
      el.addEventListener(
        "transitionend",
        (ev) => {
          if (ev.target === el && ev.propertyName === "opacity") {
            finish();
          }
        },
        { once: true }
      );
      window.setTimeout(finish, settleMs);
    };

    const revealElement = (el, immediate = false) => {
      if (el.classList.contains("is-revealed")) return;
      if (immediate) {
        el.classList.add("is-revealed", "is-reveal-done");
        return;
      }
      el.classList.add("is-revealed");
      markRevealDone(el);
    };

    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            revealElement(entry.target, false);
            revealObserver.unobserve(entry.target);
          }
        });
      },
      {
        threshold: 0.08,
        rootMargin: "0px 0px -32px 0px",
      }
    );

    const vh = window.innerHeight || document.documentElement.clientHeight;
    revealNodes.forEach((el) => {
      const rect = el.getBoundingClientRect();
      // Immediately reveal elements already above or well inside initial viewport
      if (rect.top < vh * 0.92) {
        revealElement(el, rect.bottom <= 0);
      } else {
        revealObserver.observe(el);
      }
    });

    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", (ev) => {
        if (ev.matches) {
          revealNodes.forEach((el) => revealElement(el, true));
          revealObserver.disconnect();
        }
      });
    }
  }

  // 1-Minute Film Staged Preloading & Overlay Controls
  if (filmPlayer && filmOverlay) {
    const sourceEl = filmPlayer.querySelector("source");
    const getActiveVideoSrc = () =>
      sourceEl ? sourceEl.getAttribute("src") : filmPlayer.getAttribute("src");
    const filmSection = document.getElementById("film");

    let preloadState = "idle"; // idle | loading | ready | aborted | failed
    let preloadTargetSrc = null;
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

    resetFilmPreloadForNewSource = () => {
      abortBackgroundPreload();
      userPlayRequested = false;
      preloadState = "idle";
      preloadTargetSrc = null;
      if (blobUrl) {
        const oldUrl = blobUrl;
        blobUrl = null;
        window.setTimeout(() => URL.revokeObjectURL(oldUrl), 0);
      }
      filmPlayer.preload = "metadata";
    };

    const fallbackToNativePreload = () => {
      if (filmPlayer.preload !== "auto") {
        filmPlayer.preload = "auto";
      }
    };

    const swapToBlobIfIdle = (url, expectedSrc) => {
      if (
        !filmPlayer.paused ||
        filmPlayer.currentTime > 0 ||
        userPlayRequested ||
        getActiveVideoSrc() !== expectedSrc
      ) {
        URL.revokeObjectURL(url);
        return;
      }

      blobUrl = url;
      filmPlayer.preload = "auto";
      filmPlayer.src = blobUrl;
      filmPlayer.load();
      syncSubtitleTrack();
    };

    const startVideoPreload = () => {
      const activeVideoSrc = getActiveVideoSrc();
      if (preloadState !== "idle" || !activeVideoSrc) return;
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
      preloadTargetSrc = activeVideoSrc;
      const requestedSrc = activeVideoSrc;
      preloadController =
        typeof AbortController === "function" ? new AbortController() : null;

      window
        .fetch(requestedSrc, {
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
          if (
            preloadState !== "loading" ||
            preloadTargetSrc !== requestedSrc ||
            getActiveVideoSrc() !== requestedSrc
          ) {
            return;
          }
          preloadState = "ready";
          preloadController = null;
          const typedBlob =
            rawBlob.type === "video/mp4"
              ? rawBlob
              : new Blob([rawBlob], { type: "video/mp4" });
          swapToBlobIfIdle(URL.createObjectURL(typedBlob), requestedSrc);
        })
        .catch((err) => {
          if (preloadTargetSrc === requestedSrc) {
            preloadController = null;
          }
          if (err && err.name === "AbortError") {
            return;
          }
          if (preloadTargetSrc === requestedSrc) {
            preloadState = "failed";
            fallbackToNativePreload();
          }
        });
    };

    // Defensive fallback if any browser fails to decode a blob: video source
    filmPlayer.addEventListener("error", () => {
      if (blobUrl && filmPlayer.src === blobUrl && getActiveVideoSrc()) {
        const failedUrl = blobUrl;
        blobUrl = null;
        filmPlayer.removeAttribute("src");
        filmPlayer.preload = "auto";
        filmPlayer.load();
        syncSubtitleTrack();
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
    scheduleFilmPreload = () => {
      if (document.readyState === "complete") {
        scheduleIdlePreload();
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
      anchor.addEventListener("pointerenter", startVideoPreload);
      anchor.addEventListener("focus", startVideoPreload);
      anchor.addEventListener("click", startVideoPreload);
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

  // Workbench Lightbox (Smooth Backdrop Fade + Scale)
  const workbenchTrigger = document.getElementById("workbench-trigger");
  const lightbox = document.getElementById("lightbox");
  const lightboxClose = document.getElementById("lightbox-close");
  let lightboxCloseTimer = null;

  function openLightbox() {
    if (!lightbox) return;
    if (lightboxCloseTimer) {
      window.clearTimeout(lightboxCloseTimer);
      lightboxCloseTimer = null;
    }
    lightbox.hidden = false;
    document.body.classList.add("lightbox-open");
    if (prefersReducedMotion()) {
      lightbox.classList.add("is-open");
    } else {
      void lightbox.offsetWidth;
      lightbox.classList.add("is-open");
    }
    if (lightboxClose) lightboxClose.focus();
  }

  function closeLightbox() {
    if (!lightbox || lightbox.hidden) return;
    if (lightboxCloseTimer) {
      window.clearTimeout(lightboxCloseTimer);
      lightboxCloseTimer = null;
    }
    lightbox.classList.remove("is-open");
    document.body.classList.remove("lightbox-open");
    if (workbenchTrigger) workbenchTrigger.focus();

    if (prefersReducedMotion()) {
      lightbox.hidden = true;
      return;
    }

    const finishClose = () => {
      if (lightboxCloseTimer) {
        window.clearTimeout(lightboxCloseTimer);
        lightboxCloseTimer = null;
      }
      if (!lightbox.classList.contains("is-open")) {
        lightbox.hidden = true;
      }
    };

    lightbox.addEventListener(
      "transitionend",
      (ev) => {
        if (ev.target === lightbox && ev.propertyName === "opacity") {
          finishClose();
        }
      },
      { once: true }
    );
    lightboxCloseTimer = window.setTimeout(finishClose, 320);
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

  // Smooth FAQ Accordion Expand / Collapse
  const faqItems = document.querySelectorAll(".faq-item");
  faqItems.forEach((item) => {
    const summary = item.querySelector(".faq-q");
    const body = item.querySelector(".faq-body");
    if (!summary || !body || typeof body.animate !== "function") return;

    let currentAnim = null;

    summary.addEventListener("click", (event) => {
      if (prefersReducedMotion()) return;
      event.preventDefault();

      if (currentAnim) {
        currentAnim.cancel();
        currentAnim = null;
      }

      const isCurrentlyOpen = item.open && !item.classList.contains("is-closing");

      if (!isCurrentlyOpen) {
        item.classList.remove("is-closing");
        item.open = true;
        const targetHeight = body.scrollHeight;
        currentAnim = body.animate(
          [
            { height: "0px", opacity: 0, transform: "translateY(-4px)" },
            { height: `${targetHeight}px`, opacity: 1, transform: "translateY(0)" },
          ],
          {
            duration: 280,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          }
        );
        currentAnim.onfinish = () => {
          currentAnim = null;
        };
        currentAnim.oncancel = () => {
          currentAnim = null;
        };
      } else {
        item.classList.add("is-closing");
        const startHeight = body.scrollHeight;
        currentAnim = body.animate(
          [
            { height: `${startHeight}px`, opacity: 1, transform: "translateY(0)" },
            { height: "0px", opacity: 0, transform: "translateY(-4px)" },
          ],
          {
            duration: 220,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          }
        );
        currentAnim.onfinish = () => {
          item.open = false;
          item.classList.remove("is-closing");
          currentAnim = null;
        };
        currentAnim.oncancel = () => {
          item.classList.remove("is-closing");
          currentAnim = null;
        };
      }
    });
  });

  async function writeTextToClipboard(text) {
    let copied = false;

    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = text;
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

    return copied;
  }

  // One-Click Terminal Command Copy
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const cmd =
        copyBtn.getAttribute("data-copy") ||
        "xattr -cr /Applications/ProjTidy.app";
      const copied = await writeTextToClipboard(cmd);

      if (copied) {
        if (copyTimer) window.clearTimeout(copyTimer);
        copyBtn.classList.add("is-copied");
        copyBtn.textContent = currentLang === "en" ? "Copied" : "已复制";
        copyTimer = window.setTimeout(() => {
          copyBtn.classList.remove("is-copied");
          copyBtn.textContent =
            copyBtn.getAttribute(currentLang === "en" ? "data-en" : "data-zh") ||
            "Copy";
        }, 1800);
      }
    });
  }

  // One-Click AI Agent Install Prompt Copy
  if (copyAgentPromptBtn) {
    copyAgentPromptBtn.addEventListener("click", async () => {
      const promptText = AGENT_PROMPTS[currentLang] || AGENT_PROMPTS.en;
      const copied = await writeTextToClipboard(promptText);

      if (copied) {
        if (agentPromptCopyTimer) window.clearTimeout(agentPromptCopyTimer);
        copyAgentPromptBtn.classList.add("is-copied");
        copyAgentPromptBtn.textContent =
          currentLang === "en" ? "Copied" : "已复制";
        agentPromptCopyTimer = window.setTimeout(() => {
          copyAgentPromptBtn.classList.remove("is-copied");
          copyAgentPromptBtn.textContent =
            copyAgentPromptBtn.getAttribute(
              currentLang === "en" ? "data-en" : "data-zh"
            ) || "Copy Prompt";
        }, 2000);
      }
    });
  }

  applyLanguage(currentLang, { animate: false, persist: false });
})();
