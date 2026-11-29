(() => {
  'use strict';
  const dialog = document.querySelector('#investment-dialog');
  const investment = document.querySelector('[data-appointment="investimento"]');
  if (!dialog || !investment) return;
  const ctas = [...document.querySelectorAll('[data-appointment]')];
  const gated = ctas.filter(link => link !== investment);
  const title = dialog.querySelector('h2');
  const closeButton = dialog.querySelector('[data-popup-close]');
  const whatsappButton = dialog.querySelector('[data-popup-whatsapp]');
  const programLink = dialog.querySelector('[data-popup-program]');
  const sectionPrice = document.querySelector('[data-price-source="section"]');
  const popupPrice = dialog.querySelector('[data-price-source="popup"]');
  const hasDialog = typeof dialog.showModal === 'function';
  const seen = new Set(); // One document visit. Never persisted or treated as consent.
  let popup = null, popupIndex = 0, followup = null, scrollIntent = null;
  let sectionInViewport = false, frame = 0, exposure = null, lastScrollY = window.scrollY;

  function track(name, params) {
    try { window.gtag?.('event', name, params); }
    catch { /* The journey does not depend on measurement. */ }
  }

  const foreground = () => document.visibilityState === 'visible' && document.hasFocus();
  const priceSeen = () => seen.size ? 'yes' : 'no';
  const popupParams = episode => ({ cta_id: episode.origin.dataset.appointment, popup_index: episode.index });

  function reportPopup() {
    if (popup && dialog.open && !popup.reported && foreground() && dialog.getClientRects().length) {
      popup.reported = true;
      track('investment_popup_view', popupParams(popup));
    }
  }

  function priceIsVisible(node) {
    const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
    if (!width || !height || left < x || top < y || right > x + (viewport?.width ?? window.innerWidth) ||
        bottom > y + (viewport?.height ?? window.innerHeight)) return false;
    // Intersection alone cannot detect the fixed header, floating button or top-layer dialog.
    return [left + 1, left + width / 2, right - 1].every(px =>
      [top + 1, top + height / 2, bottom - 1].every(py => {
        const hit = document.elementFromPoint(px, py);
        // Adjacent punctuation can resolve to the containing paragraph at the text edge.
        return node.contains(hit) || hit === node.parentElement;
      }));
  }

  function scheduleExposure() {
    if (!frame && foreground() && (popup || (sectionInViewport && !seen.has('section')))) {
      frame = requestAnimationFrame(sampleExposure);
    }
  }

  function sampleExposure(now) {
    frame = 0;
    if (!foreground()) { exposure = null; return; }
    reportPopup();
    const source = popup ? 'popup' : 'section';
    const candidate = popup ? popupPrice : sectionInViewport && sectionPrice;
    if (candidate && !seen.has(source) && priceIsVisible(candidate)) {
      // Also reset after an interrupted paint loop; an unobserved gap is not visibility.
      if (!exposure || exposure.source !== source || now - exposure.last > 250) {
        exposure = { source, start: now, last: now };
      }
      exposure.last = now;
      if (now - exposure.start >= 3000) {
        seen.add(source);
        gated.forEach(link => link.removeAttribute('aria-haspopup'));
        track('investment_price_exposure', { ...(popup ? popupParams(popup) : {}), price_source: source });
        exposure = null;
      }
    } else exposure = null;
    if (!popup || !popup.reported || !seen.has('popup')) scheduleExposure();
  }

  function resetExposure() {
    exposure = null;
    cancelAnimationFrame(frame);
    frame = 0;
  }

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        sectionInViewport = entry.isIntersecting && entry.intersectionRatio === 1;
        if (!sectionInViewport && exposure?.source === 'section') exposure = null;
      }
      if (seen.has('section')) observer.disconnect();
      scheduleExposure();
    }, { threshold: 1 });
    observer.observe(sectionPrice);
  }
  window.addEventListener('blur', resetExposure);
  window.addEventListener('focus', scheduleExposure);
  window.addEventListener('pagehide', resetExposure);
  window.addEventListener('pageshow', scheduleExposure);
  document.addEventListener('visibilitychange', () => {
    resetExposure();
    scheduleExposure();
  });

  function sendToWhatsApp(params) {
    track('whatsapp_click', { ...params, price_seen: priceSeen() });
    // Keep the destination out of link-click analytics, including GA4 enhanced measurement.
    window.open(investment.dataset.whatsappUrl, '_blank', 'noopener,noreferrer');
  }

  function activate(event) {
    if (!event.isTrusted || event.defaultPrevented || (event.type === 'auxclick' && event.button !== 1)) return;
    const origin = event.currentTarget;
    const cta_id = origin.dataset.appointment;
    if (popup) { event.preventDefault(); return; }
    const direct = origin === investment || seen.size > 0;
    const shouldShow = !direct && hasDialog;
    const params = { cta_id, price_seen: priceSeen(), ...(shouldShow ? { popup_index: popupIndex + 1 } : {}) };
    track('investment_cta_click', params);
    if (direct) {
      event.preventDefault();
      sendToWhatsApp({ cta_id, whatsapp_route: 'direct' });
    } else if (shouldShow) {
      try { dialog.showModal(); }
      catch { return; } // The fragment link to investment remains functional.
      event.preventDefault();
      resetExposure();
      popup = { origin, index: ++popupIndex, reported: false };
      title.focus({ preventScroll: true });
      scheduleExposure();
    }
  }

  function finish(reason, closeMethod) {
    if (!popup) return;
    reportPopup();
    const episode = popup;
    const data = popupParams(episode);
    popup = null;
    resetExposure();
    dialog.close();
    episode.origin.focus({ preventScroll: true });
    if (reason === 'whatsapp') {
      sendToWhatsApp({ ...data, whatsapp_route: 'popup' });
    } else {
      followup = { episode, reason };
      scrollIntent = null;
      if (reason === 'program') {
        track('investment_program_click', data);
        if (location.hash !== '#programa') history.pushState(null, '', '#programa');
        document.querySelector('#programa').scrollIntoView();
        document.querySelector('#programa-titulo').focus({ preventScroll: true });
      } else {
        track('investment_popup_close', { ...data, close_method: closeMethod });
      }
    }
    scheduleExposure();
  }

  function continued(type) {
    if (!followup) return;
    const { episode, reason } = followup;
    followup = null;
    scrollIntent = null;
    track('investment_site_continue', { ...popupParams(episode), continue_from: reason, interaction_type: type });
  }

  for (const eventName of ['click', 'auxclick']) {
    document.addEventListener(eventName, event => {
      if (event.isTrusted && !popup && (eventName === 'click' || event.button === 1) &&
          event.target.closest?.('a[href], button, summary')) continued('click');
    }, true);
    ctas.forEach(link => link.addEventListener(eventName, activate));
  }
  function noteScrollIntent(event) {
    if (!event.isTrusted || !followup || popup) return;
    const now = performance.now();
    const y = scrollIntent && now < scrollIntent.until ? scrollIntent.y : lastScrollY;
    scrollIntent = { y, until: now + 1000 };
  }
  window.addEventListener('wheel', noteScrollIntent, { passive: true });
  window.addEventListener('touchmove', noteScrollIntent, { passive: true });
  document.addEventListener('keydown', event => {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)) noteScrollIntent(event);
  });
  window.addEventListener('scroll', () => {
    // A compositor scroll may already have moved the page when a passive wheel listener runs.
    lastScrollY = window.scrollY;
    if (scrollIntent && performance.now() < scrollIntent.until && Math.abs(lastScrollY - scrollIntent.y) >= 16) continued('scroll');
  }, { passive: true });

  closeButton.addEventListener('click', event => { if (event.isTrusted) finish('close', 'button'); });
  whatsappButton.addEventListener('click', event => { if (event.isTrusted) finish('whatsapp'); });
  programLink.addEventListener('click', event => {
    if (!event.isTrusted) return;
    event.preventDefault();
    finish('program');
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    finish('close', 'escape');
  });
  // Prevent cycling into browser chrome at the boundaries in engines that allow it.
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const from = event.shiftKey ? closeButton : programLink;
    if (document.activeElement !== from) return;
    event.preventDefault();
    (event.shiftKey ? programLink : closeButton).focus();
  });
  if (hasDialog) gated.forEach(link => link.setAttribute('aria-haspopup', 'dialog'));
  investment.hidden = false;
})();
