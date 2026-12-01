const numbers = new Intl.NumberFormat(document.documentElement.lang);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function wheelFor(values, direction, wholeNumber = false) {
  const wheel = document.createElement('span');
  wheel.className = 'tab-total-wheel';
  if (wholeNumber) wheel.classList.add('whole-number');
  const value = values.at(-1);
  wheel.textContent = value;
  if (values.length === 1) return wheel;

  const track = document.createElement('span');
  track.className = 'tab-total-track';
  for (const label of direction > 0 ? values : values.toReversed()) {
    const digit = document.createElement('span');
    digit.textContent = label;
    track.append(digit);
  }
  wheel.replaceChildren(track);
  const top = 'translateY(0)';
  const bottom = 'translateY(-' + (values.length - 1) + 'em)';
  const animation = track.animate(
    { transform: direction > 0 ? [top, bottom] : [bottom, top] },
    { duration: 380, easing: 'cubic-bezier(.22,.68,.22,1)', fill: 'both' },
  );
  animation.onfinish = () => wheel.replaceChildren(String(value));
  return wheel;
}

export function rollingCount(total) {
  let previousCount;
  return (count, label) => {
    total.setAttribute('aria-label', label);
    if (count === previousCount) return;
    // A second close can arrive while the first set of wheels is still rolling.
    for (const animation of total.getAnimations({ subtree: true })) animation.cancel();
    const formatted = numbers.format(count);
    const direction =
      previousCount === undefined || reducedMotion.matches ? 0 : Math.sign(count - previousCount);
    // Across a digit boundary (e.g. 12 → 9), dropping the tens wheel first
    // would momentarily display 2, 1, and 0 as the global total.
    if (direction && String(previousCount).length !== String(count).length) {
      total.replaceChildren(wheelFor([numbers.format(previousCount), formatted], direction, true));
      total.dataset.count = String(count);
      previousCount = count;
      return;
    }
    let place = String(count).length - 1;
    const digits = document.createDocumentFragment();
    for (const character of formatted) {
      if (character < '0' || character > '9') {
        digits.append(character);
        continue;
      }
      const previousDigit = Math.floor((previousCount ?? count) / 10 ** place) % 10;
      const value = Number(character);
      const steps = (direction * (value - previousDigit) + 10) % 10;
      const values = direction
        ? Array.from({ length: steps + 1 }, (_, i) => (previousDigit + direction * i + 10) % 10)
        : [value];
      digits.append(wheelFor(values, direction));
      place--;
    }
    total.dataset.count = String(count);
    total.replaceChildren(digits);
    previousCount = count;
  };
}

export function loadStateLabel(open, unloaded) {
  return numbers.format(open - unloaded) + ' loaded · ' + numbers.format(unloaded) + ' unloaded';
}

export function mountReviewTotal(host) {
  const total = host.querySelector('#open-tab-total');
  const loadState = host.querySelector('#tab-load-state');
  let displayCount = rollingCount(total);
  let disposed = false;

  // Track only tab IDs and Chrome's discarded flag while this page is open.
  const tabStates = new Map();
  let pendingChanges;
  let initialized = false;
  let timer;
  function scheduleDisplay() {
    if (disposed || timer !== undefined || pendingChanges) return;
    timer = setTimeout(() => {
      timer = undefined;
      let unloaded = 0;
      for (const discarded of tabStates.values()) if (discarded) unloaded++;
      displayCount(
        tabStates.size,
        numbers.format(tabStates.size) + (tabStates.size === 1 ? ' open tab' : ' open tabs'),
      );
      loadState.textContent = loadStateLabel(tabStates.size, unloaded);
    }, 80);
  }

  function updateTab(id, discarded) {
    if (pendingChanges) {
      pendingChanges.set(id, discarded);
      return;
    }
    if (!initialized) {
      void readTabs();
      return;
    }
    if (discarded === null) tabStates.delete(id);
    else tabStates.set(id, discarded);
    scheduleDisplay();
  }

  async function readTabs() {
    // A tab can close or navigate while the initial snapshot is in flight.
    const changes = new Map();
    clearTimeout(timer);
    timer = undefined;
    pendingChanges = changes;
    try {
      const tabs = await chrome.tabs.query({});
      if (disposed || pendingChanges !== changes) return;
      tabStates.clear();
      for (const tab of tabs) if (!tab.incognito) tabStates.set(tab.id, tab.discarded);
      initialized = true;
      pendingChanges = undefined;
      for (const [id, discarded] of changes) updateTab(id, discarded);
      scheduleDisplay();
    } catch {
      if (disposed || pendingChanges !== changes) return;
      pendingChanges = undefined;
      initialized = false;
      total.textContent = '—';
      total.setAttribute('aria-label', 'Open tab count unavailable');
      loadState.textContent = '';
      delete total.dataset.count;
      displayCount = rollingCount(total);
    }
  }

  const created = (tab) => {
    if (!tab.incognito) updateTab(tab.id, tab.discarded);
  };
  const removed = (id) => updateTab(id, null);
  const updated = (id, change, tab) => {
    if (!tab.incognito && 'discarded' in change) updateTab(id, change.discarded);
  };
  chrome.tabs.onCreated.addListener(created);
  chrome.tabs.onRemoved.addListener(removed);
  chrome.tabs.onUpdated.addListener(updated);
  chrome.tabs.onReplaced.addListener(readTabs);
  void readTabs();
  return () => {
    disposed = true;
    clearTimeout(timer);
    chrome.tabs.onCreated.removeListener(created);
    chrome.tabs.onRemoved.removeListener(removed);
    chrome.tabs.onUpdated.removeListener(updated);
    chrome.tabs.onReplaced.removeListener(readTabs);
  };
}
