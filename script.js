/**
 * Pure Cinematic Scroll-Driven Canvas Animation Engine
 * with Screen 1 & Screen 2 UI Choreography
 */

(function () {
  'use strict';

  const TOTAL_FRAMES = 800;
  const FRAME_DIRECTORY = '/IOT_club frames';
  const SMOOTHING_MS = 103; // Smooth Apple-grade scroll inertia (0.15 per frame at 60Hz)
  const TIMELINE_MAX_FRAME = 755; // Active timeline maximum frame to eliminate dead zones

  // Keyframe Milestones
  const SCREEN_TWO_FADE_IN_START = 120;
  const SCREEN_TWO_PEAK_START = 180;
  const SCREEN_TWO_PEAK_END = 265;
  const SCREEN_TWO_FADE_OUT_END = 330;

  const SCREEN_THREE_FADE_IN_START = 370;
  const SCREEN_THREE_PEAK_START = 430;
  const SCREEN_THREE_PEAK_END = 490;
  const SCREEN_THREE_FADE_OUT_END = 560;

  const SCREEN_FOUR_FADE_IN_START = 680;
  const SCREEN_FOUR_PEAK_START = 745;

  // DOM Elements
  const canvas = document.getElementById('canvas-renderer');
  const ctx = canvas.getContext('2d', { alpha: false });
  const progressBar = document.getElementById('scroll-progress-line');
  const screenOneOverlay = document.getElementById('screen-one-overlay');
  const screenTwoOverlay = document.getElementById('screen-two-overlay');
  const screenThreeOverlay = document.getElementById('screen-three-overlay');
  const screenFourOverlay = document.getElementById('screen-four-overlay');
  const screenFourScrollWrapper = document.getElementById('screen4-scroll-wrapper');
  const navLinkHome = document.getElementById('nav-link-home');
  const navLinkAbout = document.getElementById('nav-link-about');
  const navLinkAchievements = document.getElementById('nav-link-achievements');
  const navLinkMembers = document.getElementById('nav-link-members');
  const navLinkContact = document.getElementById('nav-link-contact');

  // Animation State
  let targetFrame = 0;
  let currentFrame = 0;

  // Frame URL Resolver with Cache-Buster
  const FRAME_VERSION = 'v=20261015_07';
  function getFrameUrl(index) {
    const frameNumber = index + 1;
    const pad = String(frameNumber).padStart(5, '0');
    return `${FRAME_DIRECTORY}/${pad}.jpg?${FRAME_VERSION}`;
  }

  // --- Frame Pipeline ---
  // Drawing a JPEG that is not decoded yet blocks the main thread for the whole
  // decode, which is what makes scroll-scrubbing stutter. So frames are:
  //   1. downloaded as compressed blobs, coarse-to-fine (every 16th, 8th, 4th...),
  //      so there is always a nearby frame to show while the rest arrives;
  //   2. decoded off the main thread, slightly ahead of the scroll position;
  //   3. kept decoded only in a small window (a decoded 1080p frame is ~8 MB).
  const LAST_FRAME = Math.min(TOTAL_FRAMES - 1, TIMELINE_MAX_FRAME);
  const FRAME_WIDTH = 1920;
  const FRAME_HEIGHT = 1080;

  // Phones / data-saver / low-memory devices use every 2nd frame (half the download)
  const connection = navigator.connection || {};
  const IS_LITE = window.matchMedia('(pointer: coarse)').matches ||
    connection.saveData === true ||
    /2g|3g/.test(connection.effectiveType || '') ||
    (navigator.deviceMemory || 8) <= 4;
  const MIN_STRIDE = IS_LITE ? 2 : 1;
  const MAX_STRIDE = 16;

  const MAX_DOWNLOADS = IS_LITE ? 8 : 16;
  const MAX_DECODES = IS_LITE ? 3 : 4;
  const DECODE_AHEAD = IS_LITE ? 10 : 18;
  const DECODE_BEHIND = IS_LITE ? 3 : 5;
  const MAX_DECODED = DECODE_AHEAD + DECODE_BEHIND + 4;

  const frameBlobs = new Array(LAST_FRAME + 1);   // compressed frames
  const frameRequested = new Uint8Array(LAST_FRAME + 1);
  const frameFailures = new Uint8Array(LAST_FRAME + 1);
  const decodedFrames = new Map();                // index -> ImageBitmap
  const decodingFrames = new Set();
  let activeDownloads = 0;
  let decodeEpoch = 0;                            // bumped when the crop changes
  let averageDecodeMs = 12;
  let scrollDirection = 1;
  let drawnFrame = -1;

  // Horizontal crop of the source frame. Portrait screens only ever see a narrow
  // centre strip, so decoding just that strip saves most of the memory.
  let cropX = 0;
  let cropWidth = FRAME_WIDTH;

  // Progress of the coarse pass (0..1); drives the intro preloader
  function coarseProgress() {
    let loaded = 0;
    let total = 0;
    for (let i = 0; i <= LAST_FRAME; i += MAX_STRIDE) {
      total++;
      if (frameBlobs[i] || frameFailures[i] >= 3) loaded++;
    }
    return loaded / total;
  }

  // --- 0. Attractive IoT Intro Preloader Controller ---
  function initPreloader() {
    const preloader = document.getElementById('app-preloader');
    if (!preloader) return;

    const progBar = document.getElementById('preloader-progress-bar');
    const percentNum = document.getElementById('preloader-percent-num');
    const statusText = document.getElementById('preloader-status-text');

    let currentPercent = 0;
    let targetPercent = 18;
    let isComplete = false;
    const startTime = Date.now();
    const MIN_DISPLAY_TIME = 1300; // ms for a smooth, premium visual experience

    const statusMessages = [
      { at: 0, text: "Initializing IoT Core..." },
      { at: 35, text: "Loading 3D Visual Walkthrough..." },
      { at: 68, text: "Calibrating Interactive Lab..." },
      { at: 92, text: "Welcome to JSPM's JSCOE IoT Club!" }
    ];

    function updatePreloaderUI(val) {
      if (progBar) progBar.style.width = `${val}%`;
      if (percentNum) percentNum.textContent = `${Math.round(val)}%`;

      if (statusText) {
        for (let i = statusMessages.length - 1; i >= 0; i--) {
          if (val >= statusMessages[i].at) {
            statusText.textContent = statusMessages[i].text;
            break;
          }
        }
      }
    }

    document.body.classList.add('is-prewarming');

    function finish() {
      document.body.classList.remove('is-prewarming');
      preloader.classList.add('is-loaded');
      setTimeout(() => {
        preloader.style.display = 'none';
      }, 650);
    }

    const interval = setInterval(() => {
      // Real progress of the coarse frame pass
      const coarse = coarseProgress();
      targetPercent = Math.max(targetPercent, 18 + coarse * 77);

      // Smooth interpolation towards target
      if (currentPercent < targetPercent) {
        currentPercent += (targetPercent - currentPercent) * 0.16 + 0.6;
        if (currentPercent > targetPercent) currentPercent = targetPercent;
      }

      updatePreloaderUI(currentPercent);

      const elapsed = Date.now() - startTime;
      const isReady = drawnFrame >= 0 && coarse >= 1;

      if (isReady && elapsed >= MIN_DISPLAY_TIME && !isComplete) {
        targetPercent = 100;
        if (currentPercent >= 99) {
          isComplete = true;
          clearInterval(interval);
          updatePreloaderUI(100);

          setTimeout(finish, 180);
        }
      } else if (elapsed > 3200 && !isComplete) {
        // Fallback safety timeout
        isComplete = true;
        clearInterval(interval);
        updatePreloaderUI(100);
        finish();
      }
    }, 25);
  }

  // --- 1. Canvas Sizing ---
  // The canvas holds the frame at its native size and CSS (object-fit: cover)
  // scales it on the GPU, so nothing is resampled or reallocated per frame.
  function updateCrop() {
    const viewportRatio = window.innerWidth / window.innerHeight;
    // 25% spare width so a collapsing mobile URL bar never exposes the crop edge
    const width = Math.min(FRAME_WIDTH, Math.ceil(FRAME_HEIGHT * viewportRatio * 1.25 / 2) * 2);
    // Ignore small changes (URL bar), re-crop on rotation / real resizes
    const stillCovers = cropWidth >= FRAME_HEIGHT * viewportRatio || cropWidth === FRAME_WIDTH;
    if (stillCovers && cropWidth <= width * 1.5) return;

    cropWidth = width;
    cropX = Math.round((FRAME_WIDTH - width) / 2);
    decodeEpoch++;
    decodedFrames.forEach(bitmap => bitmap.close());
    decodedFrames.clear();
    decodingFrames.clear();
    drawnFrame = -1; // the old picture stays on the canvas until the new crop is ready
  }

  function handleResize() {
    measureScroll();
    updateCrop();
    updateScroll();
    decodeAround();
  }

  // --- 2. Download Scheduler ---
  // [stride, radius around the current frame]
  const DOWNLOAD_PASSES = [
    [16, Infinity], [4, 48], [8, Infinity], [1, 40], [4, Infinity], [2, Infinity], [1, Infinity]
  ];

  function nextFrameToDownload() {
    const center = Math.round(currentFrame);
    for (const [passStride, radius] of DOWNLOAD_PASSES) {
      const stride = Math.max(passStride, MIN_STRIDE);
      const base = Math.round(center / stride) * stride;
      const reach = Math.min(radius, LAST_FRAME + stride);
      for (let d = 0; d <= reach; d += stride) {
        const ahead = base + d * scrollDirection;
        if (ahead >= 0 && ahead <= LAST_FRAME && !frameRequested[ahead]) return ahead;
        const behind = base - d * scrollDirection;
        if (behind >= 0 && behind <= LAST_FRAME && !frameRequested[behind]) return behind;
      }
    }
    return -1;
  }

  function downloadFrames() {
    while (activeDownloads < MAX_DOWNLOADS) {
      const index = nextFrameToDownload();
      if (index < 0) return;
      downloadFrame(index);
    }
  }

  async function downloadFrame(index) {
    frameRequested[index] = 1;
    activeDownloads++;
    try {
      const response = await fetch(getFrameUrl(index));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      frameBlobs[index] = await response.blob();
      if (Math.abs(index - currentFrame) < 200) decodeAround();
    } catch (err) {
      frameFailures[index]++;
      if (frameFailures[index] < 3) {
        setTimeout(() => {
          frameRequested[index] = 0;
          downloadFrames();
        }, 1000 * frameFailures[index]);
      }
    }
    activeDownloads--;
    downloadFrames();
  }

  // --- 3. Decode Scheduler ---
  // While moving fast most frames are skipped anyway, so only decode every 2nd,
  // 4th... one, based on how fast we will pass that point and how fast this
  // device decodes. Slows down to every single frame as the motion settles.
  function strideAt(index) {
    const framesPerSecond = Math.abs(targetFrame - index) / SMOOTHING_MS * 1000;
    const decodesPerSecond = Math.min(120, 0.7 * MAX_DECODES * 1000 / averageDecodeMs);
    let stride = MIN_STRIDE;
    while (stride < MAX_STRIDE && framesPerSecond / stride > decodesPerSecond) stride *= 2;
    return stride;
  }

  function collectFrames(from, direction, count, wanted) {
    for (let i = from; count > 0 && i >= 0 && i <= LAST_FRAME; i += direction) {
      if (frameBlobs[i] && i % strideAt(i) === 0) {
        wanted.push(i);
        count--;
      }
    }
  }

  function decodeAround() {
    const center = Math.round(currentFrame);
    const wanted = [];
    collectFrames(center, scrollDirection, DECODE_AHEAD, wanted);
    collectFrames(center - scrollDirection, -scrollDirection, DECODE_BEHIND, wanted);

    for (const index of wanted) {
      if (decodingFrames.size >= MAX_DECODES) break;
      if (!decodedFrames.has(index) && !decodingFrames.has(index)) decodeFrame(index);
    }

    if (decodedFrames.size > MAX_DECODED) {
      const keep = new Set(wanted);
      const removable = [...decodedFrames.keys()]
        .filter(index => !keep.has(index))
        .sort((a, b) => Math.abs(b - center) - Math.abs(a - center));
      for (const index of removable) {
        if (decodedFrames.size <= MAX_DECODED) break;
        decodedFrames.get(index).close();
        decodedFrames.delete(index);
      }
    }
  }

  async function decodeFrame(index) {
    const epoch = decodeEpoch;
    const startTime = performance.now();
    decodingFrames.add(index);
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(frameBlobs[index], cropX, 0, cropWidth, FRAME_HEIGHT);
    } catch (err) {
      frameBlobs[index] = undefined; // corrupt frame: skip it, neighbours cover for it
    }
    if (epoch !== decodeEpoch) {
      if (bitmap) bitmap.close();
      return;
    }
    decodingFrames.delete(index);
    if (bitmap) {
      averageDecodeMs += (performance.now() - startTime - averageDecodeMs) * 0.1;
      decodedFrames.set(index, bitmap);
      if (!isLooping) render();
    }
    decodeAround();
  }

  // --- 4. Render ---
  // Shows the newest decoded frame between what is on screen and where we should
  // be. It may lag a moment on a slow device, but never blocks, overshoots or
  // jumps backwards.
  function render() {
    const ideal = Math.max(0, Math.min(LAST_FRAME, Math.round(currentFrame)));
    if (ideal === drawnFrame) return;

    let index = -1;
    if (drawnFrame < 0) {
      decodedFrames.forEach((bitmap, i) => {
        if (index < 0 || Math.abs(i - ideal) < Math.abs(index - ideal)) index = i;
      });
    } else {
      const step = ideal > drawnFrame ? -1 : 1;
      for (let i = ideal; i !== drawnFrame; i += step) {
        if (decodedFrames.has(i)) { index = i; break; }
      }
    }
    if (index < 0) return;

    const bitmap = decodedFrames.get(index);
    if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
    }
    ctx.drawImage(bitmap, 0, 0);
    drawnFrame = index;
  }

  // --- 5. Scroll Listener ---
  let maxScroll = 0;

  function measureScroll() {
    maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  }

  function updateScroll() {
    if (maxScroll <= 0) return;

    const scrollTop = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    const progress = Math.max(0, Math.min(1, scrollTop / maxScroll));

    targetFrame = progress * TIMELINE_MAX_FRAME;
    startLoop();

    if (progressBar) {
      progressBar.style.transform = `scaleX(${progress.toFixed(4)})`;
    }
  }

  // --- 6. RAF Physics Loop (runs only while something is moving) ---
  let isLooping = false;
  let lastTick = 0;

  function startLoop() {
    if (isLooping) return;
    isLooping = true;
    lastTick = 0;
    requestAnimationFrame(loop);
  }

  function loop(now) {
    // Time-based easing: same feel on 60Hz, 120Hz and 144Hz screens
    const elapsed = lastTick ? Math.min(now - lastTick, 100) : 1000 / 60;
    lastTick = now;

    const delta = targetFrame - currentFrame;
    if (Math.abs(delta) > 0.05) {
      scrollDirection = delta > 0 ? 1 : -1;
      currentFrame += delta * (1 - Math.exp(-elapsed / SMOOTHING_MS));
    } else {
      currentFrame = targetFrame;
      isLooping = false;
    }

    render();
    updateOverlays(currentFrame);
    decodeAround();

    if (isLooping) requestAnimationFrame(loop);
  }

  // --- 7. Multi-Screen UI Choreography ---
  // Styles are only written when they actually change.
  const overlayStates = new Map();

  function setOverlay(overlay, opacity, translateY, activeAbove) {
    if (!overlay) return;
    const shown = opacity > 0;
    const state = shown ? `${opacity.toFixed(3)}|${translateY.toFixed(1)}` : 'hidden';
    if (overlayStates.get(overlay) === state) return;
    overlayStates.set(overlay, state);

    overlay.style.opacity = opacity.toFixed(3);
    overlay.style.transform = `translateY(${translateY.toFixed(1)}px)`;
    overlay.style.visibility = shown ? 'visible' : 'hidden';
    const isActive = opacity > activeAbove;
    overlay.style.pointerEvents = isActive ? 'auto' : 'none';
    overlay.classList.toggle('active', isActive);
  }

  // Fade in (rising from below), hold, fade out (drifting up)
  function setTimedOverlay(overlay, frame, fadeInStart, peakStart, peakEnd, fadeOutEnd, activeAbove) {
    let opacity = 1;
    let translateY = 0;
    if (frame < peakStart) {
      opacity = Math.max(0, (frame - fadeInStart) / (peakStart - fadeInStart));
      translateY = (1 - opacity) * 30;
    } else if (frame > peakEnd) {
      opacity = Math.max(0, 1 - (frame - peakEnd) / (fadeOutEnd - peakEnd));
      translateY = (1 - opacity) * -30;
    }
    setOverlay(overlay, opacity, translateY, activeAbove);
  }

  let activeNavLink = navLinkHome;
  function setActiveNavLink(link) {
    if (!link || link === activeNavLink) return;
    if (activeNavLink) activeNavLink.classList.remove('active');
    link.classList.add('active');
    activeNavLink = link;
  }

  function updateOverlays(frame) {
    // 1. Screen One Overlay (Frames 0 -> 20)
    const heroFade = Math.max(0, Math.min(1, frame / 20));
    setOverlay(screenOneOverlay, 1 - heroFade, heroFade * -40, 0.15);

    // 2. Screen Two Overlay (Frames 120 -> 330, peak at 180-265)
    setTimedOverlay(screenTwoOverlay, frame, SCREEN_TWO_FADE_IN_START, SCREEN_TWO_PEAK_START,
      SCREEN_TWO_PEAK_END, SCREEN_TWO_FADE_OUT_END, 0.2);

    // 3. Screen Three Overlay (Frames 370 -> 560, peak at 430-490)
    setTimedOverlay(screenThreeOverlay, frame, SCREEN_THREE_FADE_IN_START, SCREEN_THREE_PEAK_START,
      SCREEN_THREE_PEAK_END, SCREEN_THREE_FADE_OUT_END, 0.2);

    // 4. Screen Four Overlay (Frames 680 -> end, peak from 745)
    setTimedOverlay(screenFourOverlay, frame, SCREEN_FOUR_FADE_IN_START, SCREEN_FOUR_PEAK_START,
      Infinity, Infinity, 0.25);

    // 5. The 3D carousel only spins while its screen is visible
    setCarouselRunning(frame > SCREEN_THREE_FADE_IN_START && frame < SCREEN_THREE_FADE_OUT_END);

    // 6. Navbar Active Indicator Synchronizer
    if (frame < 100) setActiveNavLink(navLinkHome);
    else if (frame < 360) setActiveNavLink(navLinkAbout);
    else if (frame < SCREEN_FOUR_FADE_IN_START) setActiveNavLink(navLinkAchievements);
    else setActiveNavLink(navLinkMembers);
  }

  // --- 8. Smooth Cinematic Navigation Controller ---
  let navigationId = 0; // a newer navigation, wheel or touch cancels the running one

  function smoothScrollToFrame(targetF, duration = 850) {
    const id = ++navigationId;
    const destScroll = maxScroll > 0 ? (targetF / TIMELINE_MAX_FRAME) * maxScroll : 0;
    const startScroll = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    const diff = destScroll - startScroll;
    if (Math.abs(diff) < 2) {
      window.scrollTo(0, destScroll);
      return;
    }

    const startTime = performance.now();

    function step(currentTime) {
      if (id !== navigationId) return;
      const progress = Math.max(0, Math.min(1, (currentTime - startTime) / duration));
      // Smooth easeInOutCubic
      const ease = progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 3) / 2;

      window.scrollTo(0, startScroll + diff * ease);
      if (progress < 1) requestAnimationFrame(step);
    }

    requestAnimationFrame(step);
  }

  // Global methods accessible directly from inline onclick
  window.goToHome = function (e) {
    if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    smoothScrollToFrame(0);
    return false;
  };

  window.goToAbout = function (e) {
    if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    smoothScrollToFrame(215);
    return false;
  };

  window.goToAchievements = function (e) {
    if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    smoothScrollToFrame(455);
    return false;
  };

  window.goToMembers = function (e) {
    if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    smoothScrollToFrame(745);
    if (screenFourScrollWrapper) {
      screenFourScrollWrapper.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return false;
  };

  window.goToContact = function (e) {
    if (e) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); }
    navigationId++;
    window.scrollTo({ top: maxScroll, behavior: 'smooth' });
    setTimeout(() => {
      const contactEl = document.getElementById('contact');
      if (contactEl && screenFourScrollWrapper) {
        contactEl.scrollIntoView({ behavior: 'smooth' });
      }
    }, 300);
    return false;
  };

  function initNavbarClicks() {
    if (navLinkHome) {
      navLinkHome.onclick = window.goToHome;
      navLinkHome.addEventListener('click', window.goToHome);
    }

    if (navLinkAbout) {
      navLinkAbout.onclick = window.goToAbout;
      navLinkAbout.addEventListener('click', window.goToAbout);
    }

    if (navLinkAchievements) {
      navLinkAchievements.onclick = window.goToAchievements;
      navLinkAchievements.addEventListener('click', window.goToAchievements);
    }

    if (navLinkMembers) {
      navLinkMembers.onclick = window.goToMembers;
      navLinkMembers.addEventListener('click', window.goToMembers);
    }

    if (navLinkContact) {
      navLinkContact.onclick = window.goToContact;
      navLinkContact.addEventListener('click', window.goToContact);
    }

    // Hero Screen CTA Buttons: "Explore Our Journey" & "About Us"
    const btnPrimaryJourney = document.querySelector('.btn-primary-journey');
    if (btnPrimaryJourney) {
      btnPrimaryJourney.onclick = window.goToAchievements;
      btnPrimaryJourney.addEventListener('click', window.goToAchievements);
    }

    const btnSecondaryAbout = document.querySelector('.btn-secondary-about');
    if (btnSecondaryAbout) {
      btnSecondaryAbout.onclick = window.goToAbout;
      btnSecondaryAbout.addEventListener('click', window.goToAbout);
    }

    const scrollInvitation = document.querySelector('.scroll-invitation-bottom');
    if (scrollInvitation) {
      scrollInvitation.style.cursor = 'pointer';
      scrollInvitation.onclick = window.goToAbout;
      scrollInvitation.addEventListener('click', window.goToAbout);
    }

    // Button: "Contact Us Below" inside members screen
    const btnGotoContact = document.querySelector('.btn-goto-contact');
    if (btnGotoContact) {
      btnGotoContact.addEventListener('click', (e) => {
        e.preventDefault();
        const contactEl = document.getElementById('contact');
        if (contactEl && screenFourScrollWrapper) {
          contactEl.scrollIntoView({ behavior: 'smooth' });
        }
      });
    }

    // Footer Links Navigation
    const footerLinkHome = document.getElementById('footer-link-home');
    if (footerLinkHome) {
      footerLinkHome.addEventListener('click', (e) => {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const footerLinkAbout = document.getElementById('footer-link-about');
    if (footerLinkAbout) {
      footerLinkAbout.addEventListener('click', (e) => {
        e.preventDefault();
        window.scrollTo({ top: (215 / TIMELINE_MAX_FRAME) * maxScroll, behavior: 'smooth' });
      });
    }

    const footerLinkAchieve = document.getElementById('footer-link-achieve');
    if (footerLinkAchieve) {
      footerLinkAchieve.addEventListener('click', (e) => {
        e.preventDefault();
        window.scrollTo({ top: (455 / TIMELINE_MAX_FRAME) * maxScroll, behavior: 'smooth' });
      });
    }

    const footerLinkMembers = document.getElementById('footer-link-members');
    if (footerLinkMembers) {
      footerLinkMembers.addEventListener('click', (e) => {
        e.preventDefault();
        window.scrollTo({ top: (745 / TIMELINE_MAX_FRAME) * maxScroll, behavior: 'smooth' });
        if (screenFourScrollWrapper) {
          screenFourScrollWrapper.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });
    }

    const footerLinkContact = document.getElementById('footer-link-contact');
    if (footerLinkContact) {
      footerLinkContact.addEventListener('click', (e) => {
        e.preventDefault();
        const contactEl = document.getElementById('contact');
        if (contactEl && screenFourScrollWrapper) {
          contactEl.scrollIntoView({ behavior: 'smooth' });
        }
      });
    }
  }

  // --- Screen 4 Instant Reverse & Seamless Scroll Forwarding ---
  function initScreenFourScrollHandling() {
    if (!screenFourScrollWrapper) return;

    screenFourScrollWrapper.addEventListener('wheel', (e) => {
      const currentWindowScroll = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;

      // When scrolling UP and inner wrapper is at or near top:
      // Instantly forward to window scroll backward (bypasses browser overscroll trap/delay)
      if (e.deltaY < 0 && screenFourScrollWrapper.scrollTop <= 2) {
        e.preventDefault();
        window.scrollBy({ top: e.deltaY, behavior: 'auto' });
        return;
      }

      // When scrolling DOWN and window has not yet reached bottom of canvas timeline:
      // Forward to window scroll to finish the entrance into the lab first
      if (e.deltaY > 0 && currentWindowScroll < maxScroll - 2) {
        e.preventDefault();
        window.scrollBy({ top: e.deltaY, behavior: 'auto' });
        return;
      }
    }, { passive: false });
  }

  // --- 10. Achievements 3D Continuous Rotating Carousel ---
  let setCarouselRunning = () => {}; // replaced once the carousel is initialised

  function initAchievementsCarousel() {
    const stage = document.getElementById('achieve-3d-stage');
    const cylinder = document.getElementById('achieve-cylinder');
    const cards = document.querySelectorAll('.achieve-card');
    const dots = document.querySelectorAll('.achieve-dot');
    const btnPrev = document.getElementById('carousel-btn-prev');
    const btnNext = document.getElementById('carousel-btn-next');
    const btnVideoPrev = document.getElementById('btn-video-prev');
    const btnVideoNext = document.getElementById('btn-video-next');

    if (!cylinder || cards.length === 0) return;

    const total = cards.length;
    const angleStep = 360 / total; // 45 deg
    const radius = 270; // 3D radius for compact cards

    let currentAngle = 0;       // Continuous smooth angle in degrees
    let targetAngle = 0;        // Target angle when clicking next/prev
    let isInteracting = false;  // When user is hovering
    let isSnapping = false;     // When animating towards a specific clicked target
    let snapResumeTimer = null;
    const ROTATION_SPEED = 0.16; // Smooth continuous rotation speed (deg per 60Hz frame)

    // Position cards initially on the cylinder
    cards.forEach((card, idx) => {
      const cardAngle = idx * angleStep;
      card.style.transform = `rotateY(${cardAngle}deg) translateZ(${radius}px)`;
    });

    cylinder.style.transition = 'none';

    function renderCarousel() {
      cylinder.style.transform = `rotateY(${-currentAngle}deg)`;

      let closestCardIdx = 0;
      let minDistance = 999;

      cards.forEach((card, idx) => {
        const cardAngle = idx * angleStep;
        let relAngle = (cardAngle - (currentAngle % 360) + 540) % 360 - 180;
        const absDist = Math.abs(relAngle);

        if (absDist < minDistance) {
          minDistance = absDist;
          closestCardIdx = idx;
        }

        // Normalized front factor (1.0 at front center, 0 at 85+ deg sides)
        const frontFactor = Math.max(0, 1 - absDist / 85);
        const scale = 0.82 + (0.24 * frontFactor);
        const opacity = 0.28 + (0.72 * frontFactor);
        const zIndex = Math.round(100 - absDist);

        card.style.transform = `rotateY(${cardAngle}deg) translateZ(${radius}px) scale(${scale.toFixed(3)})`;
        card.style.opacity = opacity.toFixed(3);
        card.style.zIndex = zIndex;

        if (frontFactor > 0.72) {
          card.classList.add('is-active');
        } else {
          card.classList.remove('is-active');
        }
      });

      dots.forEach((dot, idx) => {
        dot.classList.toggle('active', idx === closestCardIdx);
      });
    }

    let isRunning = false;
    let lastFrameTime = 0;

    function animate(now) {
      if (!isRunning) return;
      // 1 = one 60Hz frame, so the speed is the same on every refresh rate
      const ticks = lastFrameTime ? Math.min((now - lastFrameTime) * 60 / 1000, 6) : 1;
      lastFrameTime = now;

      if (isSnapping) {
        const delta = targetAngle - currentAngle;
        if (Math.abs(delta) > 0.05) {
          currentAngle += delta * (1 - Math.pow(0.88, ticks));
        } else {
          currentAngle = targetAngle;
          isSnapping = false;
        }
      } else if (!isInteracting) {
        currentAngle += ROTATION_SPEED * ticks;
        targetAngle = currentAngle;
      }

      renderCarousel();
      requestAnimationFrame(animate);
    }

    renderCarousel();

    setCarouselRunning = (shouldRun) => {
      if (shouldRun === isRunning) return;
      isRunning = shouldRun;
      lastFrameTime = 0;
      if (isRunning) requestAnimationFrame(animate);
    };

    if (stage) {
      stage.addEventListener('mouseenter', () => { isInteracting = true; });
      stage.addEventListener('mouseleave', () => {
        if (!isSnapping) isInteracting = false;
      });
    }

    function snapToAngle(angle) {
      isSnapping = true;
      targetAngle = angle;
      if (snapResumeTimer) clearTimeout(snapResumeTimer);
      snapResumeTimer = setTimeout(() => {
        isSnapping = false;
        isInteracting = false;
      }, 3000);
    }

    function stepNext() {
      const nextAngle = (Math.floor(currentAngle / angleStep) + 1) * angleStep;
      snapToAngle(nextAngle);
    }

    function stepPrev() {
      const prevAngle = (Math.ceil(currentAngle / angleStep) - 1) * angleStep;
      snapToAngle(prevAngle);
    }

    if (btnNext) btnNext.addEventListener('click', stepNext);
    if (btnPrev) btnPrev.addEventListener('click', stepPrev);
    if (btnVideoNext) btnVideoNext.addEventListener('click', stepNext);
    if (btnVideoPrev) btnVideoPrev.addEventListener('click', stepPrev);

    dots.forEach((dot, idx) => {
      dot.addEventListener('click', () => {
        const currentTurns = Math.floor(currentAngle / 360) * 360;
        let dest = currentTurns + (idx * angleStep);
        if (dest < currentAngle - 180) dest += 360;
        if (dest > currentAngle + 180) dest -= 360;
        snapToAngle(dest);
      });
    });

    cards.forEach((card, idx) => {
      card.addEventListener('click', () => {
        const currentTurns = Math.floor(currentAngle / 360) * 360;
        let dest = currentTurns + (idx * angleStep);
        if (dest < currentAngle - 180) dest += 360;
        if (dest > currentAngle + 180) dest -= 360;
        snapToAngle(dest);
      });
    });
  }

  // --- 11. Achievements Video Player ---
  function initAchievementsVideo() {
    const video = document.getElementById('achieve-video');
    const playBtn = document.getElementById('video-play-toggle');
    const playSvg = playBtn ? playBtn.querySelector('.play-icon-svg') : null;
    const pauseSvg = playBtn ? playBtn.querySelector('.pause-icon-svg') : null;
    const timeDisplay = document.getElementById('video-time');
    const seekTrack = document.getElementById('video-seek-track');
    const progBar = document.getElementById('video-progress-bar');
    const muteBtn = document.getElementById('video-mute-toggle');
    const fsBtn = document.getElementById('video-fullscreen-toggle');
    const container = video ? video.closest('.video-frame-container') : null;
    const controlsBottom = document.querySelector('.video-controls-bottom');
    const infoLeft = document.querySelector('.video-info-left');

    if (!video) return;

    function formatTime(seconds) {
      const m = Math.floor(seconds / 60) || 0;
      const s = Math.floor(seconds % 60) || 0;
      return `${m}:${s < 10 ? '0' : ''}${s}`;
    }

    const bottomPlayBtn = document.getElementById('video-bottom-play-toggle');

    function updatePlayState(isPlaying) {
      const allPlaySvgs = document.querySelectorAll('.play-icon-svg');
      const allPauseSvgs = document.querySelectorAll('.pause-icon-svg');
      allPlaySvgs.forEach(s => s.style.display = isPlaying ? 'none' : 'block');
      allPauseSvgs.forEach(s => s.style.display = isPlaying ? 'block' : 'none');

      if (playBtn) {
        playBtn.style.opacity = isPlaying ? '0' : '1';
        playBtn.style.pointerEvents = isPlaying ? 'none' : 'auto';
      }
    }

    // Keep UI state synchronized with native media events
    video.addEventListener('play', () => updatePlayState(true));
    video.addEventListener('playing', () => updatePlayState(true));
    video.addEventListener('pause', () => updatePlayState(false));
    video.addEventListener('ended', () => updatePlayState(false));

    let lastToggleTime = 0;
    function togglePlay(e) {
      if (e) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
      }

      const now = Date.now();
      if (now - lastToggleTime < 300) return;
      lastToggleTime = now;

      if (video.paused || video.ended) {
        const promise = video.play();
        if (promise !== undefined) {
          promise
            .then(() => {
              updatePlayState(true);
            })
            .catch((err) => {
              console.warn("Direct video play blocked by browser, retrying with muted audio:", err);
              video.muted = true;
              if (muteBtn) muteBtn.style.opacity = '0.5';
              video.play()
                .then(() => updatePlayState(true))
                .catch((err2) => {
                  console.error("Playback failed completely:", err2);
                });
            });
        }
      } else {
        video.pause();
        updatePlayState(false);
      }
    }

    window.toggleAchievementVideo = togglePlay;

    // Attach click listeners to all intuitive trigger elements
    if (playBtn) {
      playBtn.addEventListener('click', togglePlay);
    }
    if (bottomPlayBtn) {
      bottomPlayBtn.addEventListener('click', togglePlay);
    }
    video.addEventListener('click', togglePlay);
    if (infoLeft) {
      infoLeft.addEventListener('click', togglePlay);
    }

    // Prevent bottom controls clicks from triggering play/pause
    if (controlsBottom) {
      controlsBottom.addEventListener('click', (e) => {
        e.stopPropagation();
      });
    }

    video.addEventListener('play', () => updatePlayState(true));
    video.addEventListener('pause', () => updatePlayState(false));

    video.addEventListener('timeupdate', () => {
      if (!video.duration) return;
      const progress = (video.currentTime / video.duration) * 100;
      if (progBar) progBar.style.width = `${progress}%`;
      if (timeDisplay) {
        timeDisplay.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
      }
    });

    video.addEventListener('loadedmetadata', () => {
      if (timeDisplay) {
        timeDisplay.textContent = `0:00 / ${formatTime(video.duration)}`;
      }
    });

    video.addEventListener('error', () => {
      console.warn("Video failed loading primary source, trying fallback source...");
      if (!video.src.includes('achievementS (1).mp4')) {
        video.src = 'achievementS (1).mp4';
        video.load();
      }
    });

    if (seekTrack) {
      seekTrack.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = seekTrack.getBoundingClientRect();
        const pos = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        if (video.duration) {
          video.currentTime = pos * video.duration;
        }
      });
    }

    if (muteBtn) {
      muteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        video.muted = !video.muted;
        muteBtn.style.opacity = video.muted ? '0.5' : '1';
      });
    }

    if (fsBtn) {
      fsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!document.fullscreenElement) {
          if (container && container.requestFullscreen) {
            container.requestFullscreen().catch(() => {
              video.requestFullscreen().catch(() => {});
            });
          } else {
            video.requestFullscreen().catch(() => {});
          }
        } else {
          document.exitFullscreen().catch(() => {});
        }
      });
    }

    if (container) {
      container.addEventListener('mouseenter', () => {
        if (!video.paused && playBtn) playBtn.style.opacity = '0.85';
      });
      container.addEventListener('mouseleave', () => {
        if (!video.paused && playBtn) playBtn.style.opacity = '0';
      });
    }
  }

  // Handle URL hash navigation on initial load and hashchange
  function handleHashNavigation() {
    const hash = (window.location.hash || '').toLowerCase();
    if (hash === '#achievements') {
      setTimeout(() => { if (window.goToAchievements) window.goToAchievements(); }, 150);
    } else if (hash === '#about') {
      setTimeout(() => { if (window.goToAbout) window.goToAbout(); }, 150);
    } else if (hash === '#members') {
      setTimeout(() => { if (window.goToMembers) window.goToMembers(); }, 150);
    } else if (hash === '#contact') {
      setTimeout(() => { if (window.goToContact) window.goToContact(); }, 150);
    } else if (hash === '#home') {
      setTimeout(() => { if (window.goToHome) window.goToHome(); }, 150);
    }
  }

  // --- 12. Initialization ---
  function init() {
    initPreloader();
    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('hashchange', handleHashNavigation, { passive: true });
    window.addEventListener('wheel', () => { navigationId++; }, { passive: true });
    window.addEventListener('touchstart', () => { navigationId++; }, { passive: true });

    handleResize();
    downloadFrames();
    initNavbarClicks();
    initScreenFourScrollHandling();
    initAchievementsCarousel();
    initAchievementsVideo();
    updateOverlays(currentFrame);
    handleHashNavigation();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
