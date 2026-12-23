(() => {
  const THEME_KEY = "projtidy_theme";
  const LANG_KEY = "projtidy_lang";

  const TITLES = {
    zh: "ProjTidy — macOS 原生代码项目资产管家与安全瘦身工作台",
    en: "ProjTidy — Native macOS Code Project Asset Manager & Safe Disk Cleaner",
  };

  const DESCRIPTIONS = {
    zh: "把百个散落代码目录理成一座原生资产库：基于 Tauri v2 + Rust 打造（5.9 MB），提供高密度三栏视图、废纸篓级安全瘦身、AI 业务用途解析与 GitHub 云端同步。",
    en: "Turn 100+ scattered local repos into one native workbench. Built with Tauri v2 & Rust in 5.9 MB with Trash-only cleanup, local-first AI summaries, and safe GitHub sync.",
  };

  let currentLang = "zh";

  function getSaved(key, fallback, allowed) {
    try {
      const value = window.localStorage.getItem(key);
      return allowed.includes(value) ? value : fallback;
    } catch {
      return fallback;
    }
  }

  function setSaved(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    setSaved(THEME_KEY, theme);

    const sunIcon = document.getElementById("icon-sun");
    const moonIcon = document.getElementById("icon-moon");
    if (sunIcon && moonIcon) {
      sunIcon.style.display = theme === "dark" ? "block" : "none";
      moonIcon.style.display = theme === "light" ? "block" : "none";
    }

    const themeBtn = document.getElementById("theme-toggle");
    if (themeBtn) {
      themeBtn.setAttribute(
        "aria-label",
        currentLang === "zh"
          ? theme === "dark"
            ? "切换到浅色模式"
            : "切换到深色模式"
          : theme === "dark"
            ? "Switch to light mode"
            : "Switch to dark mode"
      );
    }
  }

  function syncLightboxCaption() {
    const captionEl = document.getElementById("window-caption");
    const lightboxCaption = document.getElementById("lightbox-caption");
    if (captionEl && lightboxCaption) {
      lightboxCaption.textContent = captionEl.textContent;
    }
  }

  function applyLang(lang) {
    currentLang = lang;
    document.documentElement.setAttribute("lang", lang === "zh" ? "zh-CN" : "en");
    document.title = TITLES[lang];

    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute("content", DESCRIPTIONS[lang]);
    }

    document.querySelectorAll("[data-zh][data-en]").forEach((el) => {
      const value = el.getAttribute(`data-${lang}`);
      if (value !== null) {
        el.textContent = value;
      }
    });

    const langBtn = document.getElementById("lang-toggle");
    if (langBtn) {
      langBtn.textContent = lang === "zh" ? "EN" : "中文";
      langBtn.setAttribute(
        "aria-label",
        lang === "zh" ? "Switch to English" : "切换为中文"
      );
    }

    const currentTheme = document.documentElement.getAttribute("data-theme") || "light";
    applyTheme(currentTheme);
    syncLightboxCaption();
    setSaved(LANG_KEY, lang);
  }

  function initHeaderScroll() {
    const header = document.getElementById("site-header");
    if (!header) return;
    const onScroll = () => {
      header.classList.toggle("is-scrolled", window.scrollY > 12);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  function initLightbox() {
    const lightbox = document.getElementById("lightbox");
    const lightboxImg = document.getElementById("lightbox-img");
    const closeBtn = document.getElementById("lightbox-close");
    const heroImg = document.getElementById("hero-shot-img");
    const viewport = document.getElementById("macos-viewport");
    const inspectBtn = document.getElementById("inspect-btn");

    if (!lightbox || !lightboxImg || !closeBtn || !heroImg) return;

    function openLightbox() {
      lightboxImg.setAttribute("src", heroImg.getAttribute("src") || "");
      lightboxImg.setAttribute("alt", heroImg.getAttribute("alt") || "ProjTidy screenshot");
      syncLightboxCaption();
      lightbox.classList.add("is-open");
      lightbox.setAttribute("aria-hidden", "false");
      document.body.style.overflow = "hidden";
    }

    function closeLightbox() {
      lightbox.classList.remove("is-open");
      lightbox.setAttribute("aria-hidden", "true");
      document.body.style.overflow = "";
    }

    if (viewport) viewport.addEventListener("click", openLightbox);
    if (inspectBtn) inspectBtn.addEventListener("click", openLightbox);
    closeBtn.addEventListener("click", closeLightbox);

    lightbox.addEventListener("click", (event) => {
      if (event.target === lightbox) {
        closeLightbox();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && lightbox.classList.contains("is-open")) {
        closeLightbox();
      }
    });
  }

  function initTerminalTabs() {
    const tabs = document.querySelectorAll(".term-tab[data-term-panel]");
    const panels = document.querySelectorAll(".term-panel[data-panel-id]");
    if (!tabs.length || !panels.length) return;

    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        const targetId = tab.getAttribute("data-term-panel");
        tabs.forEach((t) => t.setAttribute("aria-selected", t === tab ? "true" : "false"));
        panels.forEach((panel) => {
          panel.hidden = panel.getAttribute("data-panel-id") !== targetId;
        });
      });
    });
  }

  function initCopyButtons() {
    document.querySelectorAll(".copy-btn[data-copy-target]").forEach((btn) => {
      let timerId = null;

      btn.addEventListener("click", async () => {
        const targetId = btn.getAttribute("data-copy-target");
        const codeEl = targetId ? document.getElementById(targetId) : null;
        if (!codeEl) return;

        const text = codeEl.textContent.trim();
        let copied = false;

        if (navigator.clipboard && navigator.clipboard.writeText) {
          try {
            await Promise.race([
              navigator.clipboard.writeText(text),
              new Promise((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 150)),
            ]);
            copied = true;
          } catch {
            copied = false;
          }
        }

        if (!copied) {
          const area = document.createElement("textarea");
          area.value = text;
          area.setAttribute("readonly", "");
          area.style.position = "fixed";
          area.style.opacity = "0";
          document.body.appendChild(area);
          area.select();
          try {
            copied = document.execCommand("copy");
          } catch {
            copied = false;
          }
          document.body.removeChild(area);
        }

        if (copied) {
          btn.classList.add("is-copied");
          btn.textContent = currentLang === "zh" ? "✓ 已复制" : "✓ Copied";
          if (timerId) window.clearTimeout(timerId);
          timerId = window.setTimeout(() => {
            btn.classList.remove("is-copied");
            btn.textContent = btn.getAttribute(`data-${currentLang}`) || "Copy";
          }, 1800);
        }
      });
    });
  }

  function initFaqAccordion() {
    const items = document.querySelectorAll(".faq-item");
    items.forEach((item) => {
      const trigger = item.querySelector(".faq-trigger");
      if (!trigger) return;

      trigger.addEventListener("click", () => {
        const willOpen = !item.classList.contains("is-open");
        items.forEach((other) => {
          other.classList.remove("is-open");
          const btn = other.querySelector(".faq-trigger");
          if (btn) btn.setAttribute("aria-expanded", "false");
        });
        if (willOpen) {
          item.classList.add("is-open");
          trigger.setAttribute("aria-expanded", "true");
        }
      });
    });
  }

  function initBentoFilterDemo() {
    const chips = document.querySelectorAll(".filter-chip");
    chips.forEach((chip) => {
      chip.addEventListener("click", () => {
        chips.forEach((c) => c.classList.remove("is-active"));
        chip.classList.add("is-active");
      });
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    const savedTheme = getSaved(THEME_KEY, "light", ["dark", "light"]);
    const savedLang = getSaved(LANG_KEY, "zh", ["zh", "en"]);

    applyTheme(savedTheme);
    applyLang(savedLang);

    const themeToggle = document.getElementById("theme-toggle");
    if (themeToggle) {
      themeToggle.addEventListener("click", () => {
        const current = document.documentElement.getAttribute("data-theme") || "light";
        applyTheme(current === "dark" ? "light" : "dark");
      });
    }

    const langToggle = document.getElementById("lang-toggle");
    if (langToggle) {
      langToggle.addEventListener("click", () => {
        applyLang(currentLang === "zh" ? "en" : "zh");
      });
    }

    initHeaderScroll();
    initLightbox();
    initTerminalTabs();
    initCopyButtons();
    initFaqAccordion();
    initBentoFilterDemo();
  });
})();
