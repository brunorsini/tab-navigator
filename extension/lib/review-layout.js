// Static markup shared by the organizer and the standalone close review.
// Tab data is inserted later with textContent, never into this template.
const markup = `
<header class="review-top">
  <a class="review-brand" href="options.html"
    ><img src="icons/256.png" alt="" />Tab Navigator</a
  >
  <div class="tab-total" title="Open tabs across all regular windows in this Chrome profile">
    <span id="open-tab-total" role="img" aria-label="Loading tab count">—</span>
    <div class="tab-total-caption">
      <div class="tab-total-label">
        <strong>Open tabs</strong>
        <button
          class="resource-help-button"
          popovertarget="tab-resource-help"
          aria-label="About tab memory and CPU"
        >
          <span aria-hidden="true">i</span>
        </button>
      </div>
      <span
        id="tab-load-state"
        title="Chrome has already released the page contents of unloaded tabs."
      ></span>
    </div>
  </div>
  <div id="tab-resource-help" popover>
    <strong>Tab memory and CPU</strong>
    <p>
      Unloaded tabs still appear in Chrome, but Chrome has already released their page contents.
      A loaded tab can be idle.
    </p>
    <p>
      For live memory and CPU readings, open Chrome’s <b>⋮ menu → More tools → Task manager</b>.
    </p>
  </div>
</header>
<div class="review-shell">
  <div class="review-eyebrow" id="eyebrow">TAB CLEANUP / DUPLICATES</div>
  <div class="hero">
    <div>
      <h1 id="heading">Choose what stays.</h1>
      <p id="intro">Choose the copies to keep. You can undo a close for one minute.</p>
    </div>
  </div>
  <section class="review-stats" id="review-stats" aria-label="Review summary">
    <div><strong id="stat-one">—</strong><span id="stat-one-label">repeated pages</span></div>
    <div><strong id="stat-two">—</strong><span id="stat-two-label">open copies</span></div>
    <div>
      <strong id="stat-three">—</strong><span id="stat-three-label">marked to close</span>
    </div>
  </section>
  <div id="duplicates-tools" class="review-tools">
    <label class="review-search"
      ><span aria-hidden="true">⌕</span
      ><input
        id="filter"
        type="search"
        placeholder="Filter duplicate pages by title or address"
        aria-label="Filter duplicate pages by title or address"
        aria-controls="cards" /></label
    ><button id="keep-all" class="subtle-button">Keep all</button
    ><button id="use-suggestions" class="subtle-button">Use suggestions</button>
  </div>
  <p id="filter-scope" class="filter-scope" role="status" hidden></p>
  <div id="review-tools" class="review-tools" hidden>
    <button id="back" class="subtle-button">← Choose copies</button
    ><button id="check-permission" class="subtle-button" hidden>Allow input checks…</button
    ><label id="unchecked-label" class="unchecked-option"
      ><input id="include-unchecked" type="checkbox" /> Include unchecked tabs</label
    >
  </div>
  <p id="explanation" class="review-explanation">
    Same full address, including everything after ? and #. The newest copy, pinned tabs, active
    tabs, and audio stay open by default. Matching addresses can still contain different drafts.
  </p>
  <div id="review-notice" class="review-notice" role="status" hidden></div>
  <div id="working" class="working" role="status" hidden>
    <span class="spinner" aria-hidden="true"></span>
    <div>
      <strong>Checking the tabs you chose…</strong>
      <p>Only a quick input check. Sleeping tabs stay asleep. No typed text is saved.</p>
    </div>
  </div>
  <div id="cards" class="duplicate-cards"></div>
  <div id="empty-review" class="review-empty" hidden>
    <span aria-hidden="true">✓</span>
    <h2 id="empty-heading">No repeated addresses.</h2>
    <p id="empty-copy">Each open page has its own address. You're all set.</p>
  </div>
  <button id="show-more" class="subtle-button show-more" hidden>Show more</button>
</div>
<footer class="review-dock">
  <div
    id="undo-bars"
    class="undo-stack"
    role="region"
    aria-label="Recently closed tabs"
    hidden
  ></div>
  <div class="dock-inner" id="dock-inner">
    <div class="dock-copy">
      <strong id="plan-summary">Preparing your tabs…</strong
      ><span id="plan-detail">You can undo a close for one minute.</span>
    </div>
    <div class="dock-actions">
      <button id="primary" class="primary-button" disabled>Close marked tabs</button>
    </div>
  </div>
</footer>
`;

export function renderReviewLayout(host, embedded) {
  const parsed = new DOMParser().parseFromString(markup, 'text/html');
  if (embedded) {
    const top = parsed.querySelector('.review-top');
    const hero = parsed.querySelector('.hero');
    const heading = parsed.getElementById('heading');
    const title = parsed.createElement('h2');
    title.id = heading.id;
    heading.replaceWith(title);
    parsed.getElementById('eyebrow').remove();
    parsed.getElementById('open-tab-total').remove();
    parsed.querySelector('.tab-total-label strong').textContent = 'Tab activity';
    hero.append(parsed.querySelector('.tab-total'), parsed.getElementById('tab-resource-help'));
    top.remove();
  } else {
    parsed.querySelector('.review-shell').setAttribute('role', 'main');
    const home = parsed.createElement('a');
    home.className = 'review-organizer-link';
    home.href = 'organize.html';
    home.textContent = 'Organize tabs';
    parsed.querySelector('.review-brand').after(home);
  }
  host.replaceChildren(...Array.from(parsed.body.children, (el) => document.importNode(el, true)));
}
