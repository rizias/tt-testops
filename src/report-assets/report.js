var SPLIT_MIN = 20;
var SPLIT_MAX = 80;
function applySplitWidth(percent) {
  var minPane = (Math.min(240, window.innerWidth / 2) / window.innerWidth) * 100;
  var value = Math.min(Math.min(SPLIT_MAX, 100 - minPane), Math.max(Math.max(SPLIT_MIN, minPane), percent));
  document.documentElement.style.setProperty('--split-w', value + '%');
  return value;
}
window.addEventListener('resize', function () {
  var now = parseFloat(document.documentElement.style.getPropertyValue('--split-w')) || 50;
  applySplitWidth(now);
});
try {
  var saved = parseFloat(localStorage.getItem('tt-split-w'));
  if (saved === saved) applySplitWidth(saved);
} catch {}

var gutter = document.getElementById('gutter');
if (gutter) {
  gutter.addEventListener('pointerdown', function (e) {
    if (!isSplit()) return;
    e.preventDefault();
    gutter.setPointerCapture(e.pointerId);
    document.body.classList.add('resizing');
  });
  gutter.addEventListener('pointermove', function (e) {
    if (!document.body.classList.contains('resizing')) return;
    applySplitWidth((e.clientX / window.innerWidth) * 100);
  });
  var release = function (e) {
    if (!document.body.classList.contains('resizing')) return;
    document.body.classList.remove('resizing');
    if (gutter.hasPointerCapture && gutter.hasPointerCapture(e.pointerId)) {
      gutter.releasePointerCapture(e.pointerId);
    }
    var now = document.documentElement.style.getPropertyValue('--split-w');
    try {
      localStorage.setItem('tt-split-w', parseFloat(now));
    } catch {}
  };
  gutter.addEventListener('pointerup', release);
  gutter.addEventListener('pointercancel', release);
  gutter.addEventListener('dblclick', function () {
    applySplitWidth(50);
    try {
      localStorage.setItem('tt-split-w', 50);
    } catch {}
  });
}

function toc() {
  return document.getElementById('section-toc');
}
function paneEl() {
  return document.getElementById('pane');
}
function zeroEl() {
  return document.getElementById('pane-zero');
}
function isSplit() {
  return document.body.classList.contains('split');
}
var currentCase = null;
var currentInner = null;

function clearCase() {
  if (currentCase && currentInner) currentCase.appendChild(currentInner);
  if (currentCase) currentCase.classList.remove('case_current');
  currentCase = null;
  currentInner = null;
  var head = document.querySelector('.paneHead');
  if (head) head.remove();
  var zero = zeroEl();
  if (zero) zero.hidden = false;
}
function selectCase(box) {
  var pane = paneEl();
  if (!box || !pane || box === currentCase) return;
  var inner = box.querySelector(':scope > .caseInner');
  var head = box.querySelector(':scope > summary');
  if (!inner || !head) return;
  clearCase();
  var title = document.createElement('div');
  title.className = 'paneHead';
  title.innerHTML = head.innerHTML;
  pane.appendChild(title);
  pane.appendChild(inner);
  currentCase = box;
  currentInner = inner;
  box.classList.add('case_current');
  var zero = zeroEl();
  if (zero) zero.hidden = true;
  pane.scrollTop = 0;
  try {
    localStorage.setItem('tt-case', box.id);
  } catch {}
}
function restoreSelected() {
  var id = null;
  try {
    id = localStorage.getItem('tt-case');
  } catch {}
  if (!id) return;
  var box = document.getElementById(id);
  if (!box || !box.classList.contains('case')) return;
  for (var node = box.parentElement; node; node = node.parentElement) {
    if (node.matches && node.matches('details.group')) node.open = true;
  }
  selectCase(box);
  var head = box.querySelector(':scope > summary');
  if (head && head.scrollIntoView) head.scrollIntoView({ block: 'center' });
}
function setView(split) {
  document.body.classList.toggle('split', split);
  var b = document.querySelector('[data-act="view"]');
  if (b) b.textContent = split ? 'документом' : 'две колонки';
  try {
    localStorage.setItem('tt-view', split ? 'split' : 'doc');
  } catch {}
  if (split) {
    showToc(false);
    var boxes = document.querySelectorAll('details.case');
    for (var i = 0; i < boxes.length; i++) boxes[i].open = false;
    restoreSelected();
  } else {
    clearCase();
  }
  scheduleFoldControl();
  scheduleLayout();
}
try {
  if (localStorage.getItem('tt-view') === 'split') setView(true);
} catch {}
function tocButton() {
  return document.querySelector('[data-act="toc"]');
}
function showToc(on) {
  var panel = toc();
  if (!panel) return;
  panel.hidden = !on;
  var b = tocButton();
  if (b) b.setAttribute('aria-expanded', String(on));
  if (on) {
    var field = panel.querySelector('.tocSearch');
    if (field) field.focus();
    var here = panel.querySelector('.tocRow_here');
    if (here && here.scrollIntoView) here.scrollIntoView({ block: 'nearest' });
  } else if (b) b.focus();
}

document.addEventListener('click', function (e) {
  var img = e.target.closest && e.target.closest('.blockBody img, .comment img');
  if (img && img.getAttribute('src')) {
    e.preventDefault();
    openViewer(img);
    return;
  }

  var caseHead = e.target.closest && e.target.closest('details.case > summary');
  if (caseHead && isSplit() && !(e.target.closest && e.target.closest('a, .ctl'))) {
    e.preventDefault();
    selectCase(caseHead.parentElement);
    return;
  }

  if (jumpToSection(e)) return;
  handleReportControl(e);
});

function jumpToSection(e) {
  var row = e.target.closest && e.target.closest('.tocRow');
  var jump = row ? row.querySelector('[data-section-target]') : null;
  if (!jump) jump = e.target.closest && e.target.closest('[data-section-target]');
  if (jump) {
    e.preventDefault();
    var target = document.getElementById(jump.dataset.sectionTarget);
    if (!target) return true;
    for (var node = target.parentElement; node; node = node.parentElement) {
      if (node.matches && node.matches('details.group')) node.open = true;
    }
    var was = document.querySelector('.tocRow_here');
    if (was) was.classList.remove('tocRow_here');
    var row = jump.closest('.tocRow');
    if (row) row.classList.add('tocRow_here');
    requestAnimationFrame(function () {
      target.scrollIntoView({ block: 'start' });
    });
    return true;
  }
  return false;
}

function handleReportControl(e) {
  var b = e.target.closest && e.target.closest('.ctl, .toTop');
  if (!b || b.hasAttribute('href')) return;
  e.preventDefault();
  e.stopPropagation();
  var act = b.dataset.act;

  if (act === 'copy') {
    copyCase(b);
    return;
  }
  if (act === 'toc') {
    showToc(toc() && toc().hidden);
    return;
  }
  if (act === 'view') {
    setView(!document.body.classList.contains('split'));
    return;
  }
  if (act === 'close-toc') {
    showToc(false);
    return;
  }

  if (act === 'toggle-section' || act === 'toggle-case') {
    toggleBlock(b);
    return;
  }

  if (act === 'toggle-all') {
    toggleAll();
    return;
  }

  if (b.classList.contains('toTop')) {
    var top = document.getElementById('page-top');
    if (top) top.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function copyCase(b) {
  var name = b.dataset.caseName || '';
  var url = b.dataset.caseUrl || '';
  var plain = name + ' — ' + url;
  var done = function () {
    b.classList.add('ctl_done');
    setTimeout(function () {
      b.classList.remove('ctl_done');
    }, 1200);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(plain).then(done, function () {
      fallbackCopy(plain);
      done();
    });
  } else {
    fallbackCopy(plain);
    done();
  }
}
function fallbackCopy(text) {
  var field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  try {
    document.execCommand('copy');
  } catch {}
  field.remove();
}

var search = document.querySelector('.tocSearch');
if (search) {
  search.addEventListener('input', function () {
    var q = search.value.trim().toLowerCase();
    var items = document.querySelectorAll('.tocTree li[data-search]');
    for (var i = 0; i < items.length; i++) {
      var hit = !q || items[i].dataset.search.indexOf(q) !== -1;
      items[i].hidden = !hit;
      if (hit && q) {
        for (var up = items[i].parentElement; up; up = up.parentElement) {
          if (up.tagName === 'LI') up.hidden = false;
          if (up.classList && up.classList.contains('tocTree')) break;
        }
      }
    }
  });
}

var heads = [].slice.call(document.querySelectorAll('details.group > summary'));
function markHere(id) {
  var row = document.querySelector('[data-section-target="' + id + '"]');
  row = row && row.closest('.tocRow');
  if (!row || row.classList.contains('tocRow_here')) return;
  var was = document.querySelector('.tocRow_here');
  if (was) was.classList.remove('tocRow_here');
  row.classList.add('tocRow_here');
  var panel = toc();
  if (panel && !panel.hidden && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
}
function updateHere() {
  var toolbar = 80;
  var step = 30;
  var best = null;
  var bestDepth = -1;
  for (var i = 0; i < heads.length; i++) {
    var head = heads[i];
    var box = head.getBoundingClientRect();
    var group = head.parentElement;
    if (!group || box.bottom < 0) continue;
    var depth = Number(group.getAttribute('data-depth') || 0);
    if (box.top > toolbar + depth * step + 8) continue;
    if (depth >= bestDepth) {
      best = head;
      bestDepth = depth;
    }
  }
  if (best) markHere(best.id);
}
if (heads.length && window.IntersectionObserver) {
  var spy = new IntersectionObserver(updateHere, { rootMargin: '-92px 0px -92% 0px' });
  for (var h = 0; h < heads.length; h++) spy.observe(heads[h]);
  updateHere();
}

var toTopButton = document.querySelector('.toTop');
var sentinel = document.getElementById('top-sentinel');
if (toTopButton && sentinel && window.IntersectionObserver) {
  new IntersectionObserver(function (entries) {
    toTopButton.hidden = entries[0].isIntersecting;
  }).observe(sentinel);
}

var viewer = null;
function openViewer(img) {
  if (!viewer) {
    viewer = document.createElement('div');
    viewer.className = 'viewer';
    viewer.innerHTML = '<button class="viewerClose" title="Закрыть (Esc)">×</button><img alt="">';
    document.body.appendChild(viewer);
    viewer.addEventListener('click', function (e) {
      if (e.target.tagName === 'IMG') {
        zoomAt(e);
        return;
      }
      closeViewer();
    });
  }
  var full = viewer.querySelector('img');
  full.src = img.getAttribute('src');
  full.alt = img.getAttribute('alt') || '';
  viewer.classList.remove('viewer_zoom');
  viewer.classList.add('viewer_on');
  document.body.classList.add('locked');
}
function zoomAt(e) {
  var on = !viewer.classList.contains('viewer_zoom');
  var box = e.target.getBoundingClientRect();
  var rx = (e.clientX - box.left) / box.width;
  var ry = (e.clientY - box.top) / box.height;
  viewer.classList.toggle('viewer_zoom', on);
  if (!on) return;
  var full = viewer.querySelector('img');
  viewer.scrollLeft = full.offsetWidth * rx - viewer.clientWidth / 2;
  viewer.scrollTop = full.offsetHeight * ry - viewer.clientHeight / 2;
}
function closeViewer() {
  if (!viewer) return;
  viewer.classList.remove('viewer_on', 'viewer_zoom');
  document.body.classList.remove('locked');
}
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  if (viewer && viewer.classList.contains('viewer_on')) {
    closeViewer();
    return;
  }
  if (toc() && !toc().hidden) showToc(false);
});

var layoutPending = false;
function syncLayout() {
  var root = document.documentElement;
  var toolbar = document.querySelector('.toolbar');
  var filters = document.querySelector('.caseFilters');
  if (toolbar) root.style.setProperty('--toolbar-h', Math.ceil(toolbar.getBoundingClientRect().height) + 'px');
  if (filters) root.style.setProperty('--filters-h', Math.ceil(filters.getBoundingClientRect().height) + 'px');
  var tree = document.getElementById('tree');
  if (!tree) return;
  var bounds = tree.getBoundingClientRect();
  var heads = tree.querySelectorAll('details > summary');
  for (var i = 0; i < heads.length; i++) {
    var rect = heads[i].getBoundingClientRect();
    if (!rect.width) continue;
    var offset =
      (toolbar ? Math.ceil(toolbar.getBoundingClientRect().height) : 0) +
      (filters ? Math.ceil(filters.getBoundingClientRect().height) : 0);
    for (
      var parent = heads[i].parentElement.parentElement.closest('details.group');
      parent;
      parent = parent.parentElement.closest('details.group')
    ) {
      offset += Math.ceil(parent.querySelector(':scope > summary').getBoundingClientRect().height);
    }
    heads[i].style.setProperty('--sticky-top', offset + 'px');
    heads[i].style.setProperty('--anchor-offset', offset + Math.ceil(rect.height) + 8 + 'px');
    heads[i].style.setProperty('--bleed-left', Math.max(0, rect.left - bounds.left) + 'px');
    heads[i].style.setProperty('--bleed-right', Math.max(0, bounds.left + tree.clientWidth - rect.right) + 'px');
  }
}
function scheduleLayout() {
  if (layoutPending) return;
  layoutPending = true;
  requestAnimationFrame(function () {
    layoutPending = false;
    syncLayout();
  });
}
if (window.ResizeObserver) {
  var layoutObserver = new ResizeObserver(scheduleLayout);
  var observed = document.querySelectorAll('.toolbar,.caseFilters,#tree');
  for (var i = 0; i < observed.length; i++) layoutObserver.observe(observed[i]);
}
window.addEventListener('resize', scheduleLayout);
scheduleLayout();

var selectedTags = new Set();
var tagMode = 'any';
var tagTrigger = document.querySelector('.tagTrigger');
var tagMenu = document.querySelector('.tagPopover');
var tagSearch = document.querySelector('.tagSearch');
var tagChecks = document.querySelectorAll('.tagOption input');
function placeTagMenu() {
  if (!tagMenu || tagMenu.hidden) return;
  var rect = tagTrigger.getBoundingClientRect();
  var viewportWidth = document.documentElement.clientWidth;
  var width = Math.min(360, viewportWidth - 24);
  tagMenu.style.width = width + 'px';
  tagMenu.style.left = Math.max(12, Math.min(rect.left, viewportWidth - width - 12)) + 'px';
  tagMenu.style.maxHeight = Math.max(1, window.innerHeight - 24) + 'px';
  var height = tagMenu.getBoundingClientRect().height;
  var top = rect.bottom + 8;
  if (top + height > window.innerHeight - 12) {
    top = rect.top - height - 8 >= 12 ? rect.top - height - 8 : window.innerHeight - height - 12;
  }
  tagMenu.style.top = Math.max(12, top) + 'px';
}
function closeTagMenu(focus) {
  if (!tagMenu) return;
  tagMenu.hidden = true;
  tagTrigger.setAttribute('aria-expanded', 'false');
  if (focus) tagTrigger.focus({ preventScroll: true });
}
function drawSelectedTags() {
  var area = document.querySelector('.selectedTags');
  if (!area) return;
  area.replaceChildren();
  selectedTags.forEach(function (tag) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'selectedTag';
    button.dataset.removeTag = tag;
    button.setAttribute('aria-label', 'Убрать тег ' + tag);
    var name = document.createElement('span');
    name.textContent = tag;
    var icon = document.createElement('span');
    icon.textContent = '×';
    icon.setAttribute('aria-hidden', 'true');
    button.append(name, icon);
    area.append(button);
  });
  area.hidden = selectedTags.size === 0;
  var count = document.querySelector('.tagSelectedCount');
  count.textContent = String(selectedTags.size);
  count.hidden = selectedTags.size === 0;
  tagTrigger.classList.toggle('tagTrigger_active', selectedTags.size > 0);
}
function tagsChanged() {
  drawSelectedTags();
  filterCases();
  scheduleLayout();
  requestAnimationFrame(placeTagMenu);
}
if (tagMenu) {
  document.body.append(tagMenu);
  tagTrigger.addEventListener('click', function () {
    if (!tagMenu.hidden) {
      closeTagMenu(false);
      return;
    }
    tagMenu.hidden = false;
    tagTrigger.setAttribute('aria-expanded', 'true');
    placeTagMenu();
    tagSearch.focus({ preventScroll: true });
  });
  tagSearch.addEventListener('input', function () {
    var q = tagSearch.value.trim().toLowerCase();
    var options = document.querySelectorAll('.tagOption');
    var count = 0;
    for (var i = 0; i < options.length; i++) {
      options[i].hidden = options[i].dataset.tagSearch.indexOf(q) === -1;
      if (!options[i].hidden) count++;
    }
    document.querySelector('.tagEmpty').hidden = count > 0;
  });
  tagMenu.addEventListener('change', function (event) {
    var check = event.target.closest('.tagOption input');
    if (!check) return;
    if (check.checked) selectedTags.add(check.value);
    else selectedTags.delete(check.value);
    tagsChanged();
  });
  tagMenu.addEventListener('click', function (event) {
    var mode = event.target.closest('[data-tag-mode]');
    if (mode) {
      tagMode = mode.dataset.tagMode;
      var modes = tagMenu.querySelectorAll('[data-tag-mode]');
      for (var i = 0; i < modes.length; i++) modes[i].setAttribute('aria-pressed', String(modes[i] === mode));
      filterCases();
    }
    if (event.target.closest('.tagClear')) {
      selectedTags.clear();
      for (var c = 0; c < tagChecks.length; c++) tagChecks[c].checked = false;
      tagsChanged();
    }
    if (event.target.closest('.tagDone')) closeTagMenu(true);
  });
  document.addEventListener('click', function (event) {
    var remove = event.target.closest('[data-remove-tag]');
    if (remove) {
      selectedTags.delete(remove.dataset.removeTag);
      for (var i = 0; i < tagChecks.length; i++)
        if (tagChecks[i].value === remove.dataset.removeTag) tagChecks[i].checked = false;
      tagsChanged();
    }
    if (!tagMenu.contains(event.target) && !tagTrigger.contains(event.target)) closeTagMenu(false);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !tagMenu.hidden) closeTagMenu(true);
  });
  var outsideScroll = function (event) {
    if (!tagMenu.hidden && !tagMenu.contains(event.target)) closeTagMenu(false);
  };
  document.addEventListener('wheel', outsideScroll, { capture: true, passive: true });
  document.addEventListener('touchmove', outsideScroll, { capture: true, passive: true });
  document.addEventListener('pointerdown', function (event) {
    if (!tagMenu.contains(event.target) && !tagTrigger.contains(event.target)) closeTagMenu(false);
  });
  window.addEventListener('resize', placeTagMenu);
}

function foldTargets() {
  var nodes = document.querySelectorAll(isSplit() ? '#tree details.group' : '#tree details');
  return [].filter.call(nodes, function (node) {
    return !node.closest('[hidden]');
  });
}
function updateFoldControl() {
  var button = document.querySelector('[data-act="toggle-all"]');
  if (!button) return;
  var nodes = foldTargets();
  var expanded =
    nodes.length > 0 &&
    nodes.every(function (node) {
      return node.open;
    });
  button.textContent = expanded ? 'свернуть всё' : 'развернуть всё';
  button.setAttribute('aria-expanded', String(expanded));
  button.disabled = nodes.length === 0;
  var controls = document.querySelectorAll('.foldControl');
  for (var i = 0; i < controls.length; i++) {
    var owner = controls[i].closest('details');
    if (!owner) continue;
    var action = owner.open ? 'Свернуть ' : 'Развернуть ';
    controls[i].textContent = owner.open ? 'свернуть' : 'развернуть';
    controls[i].setAttribute('aria-expanded', String(owner.open));
    controls[i].setAttribute('aria-label', action + controls[i].dataset.foldName);
    controls[i].title = action + controls[i].dataset.foldName;
  }
}
var foldPending = false;
function scheduleFoldControl() {
  if (foldPending) return;
  foldPending = true;
  requestAnimationFrame(function () {
    foldPending = false;
    updateFoldControl();
    scheduleLayout();
  });
}
function toggleAll() {
  var nodes = foldTargets();
  var open = !nodes.every(function (node) {
    return node.open;
  });
  for (var i = 0; i < nodes.length; i++) nodes[i].open = open;
  updateFoldControl();
}
document.addEventListener('toggle', scheduleFoldControl, true);
function toggleBlock(button) {
  var owner = button.closest('details');
  if (!owner) return;
  var open = !owner.open;
  owner.open = open;
  if (open && owner.classList.contains('group')) {
    var inside = owner.querySelectorAll(isSplit() ? 'details.group' : 'details');
    for (var i = 0; i < inside.length; i++) if (!inside[i].closest('[hidden]')) inside[i].open = true;
  }
  updateFoldControl();
}
var treeFilter = document.querySelector('.treeFilter');
function filterCases() {
  var q = treeFilter.value.trim().toLowerCase();
  var chosen = Array.from(selectedTags, function (value) {
    return value.toLowerCase();
  });
  var boxes = document.querySelectorAll('#tree details.case');
  var count = 0;
  for (var i = 0; i < boxes.length; i++) {
    var tags = JSON.parse(boxes[i].dataset.tags || '[]');
    var matches = function (tag) {
      return tags.indexOf(tag) !== -1;
    };
    var found = chosen.length === 0 || (tagMode === 'all' ? chosen.every(matches) : chosen.some(matches));
    boxes[i].hidden = !found || (q && (boxes[i].dataset.find || '').indexOf(q) === -1);
    if (!boxes[i].hidden) count++;
  }
  filterGroups(q || chosen.length);
  if (currentCase && currentCase.hidden) {
    clearCase();
    try {
      localStorage.removeItem('tt-case');
    } catch {}
  }
  document.querySelector('.filterCount').textContent = 'Показано ' + count + ' из ' + boxes.length;
  updateFoldControl();
}
function filterGroups(openMatches) {
  var groups = document.querySelectorAll('#tree details.group');
  for (var g = groups.length - 1; g >= 0; g--) {
    var alive = groups[g].querySelector('details.case:not([hidden]), details.group:not([hidden])');
    groups[g].hidden = !alive;
    if (alive && openMatches) groups[g].open = true;
  }
}

if (treeFilter) {
  treeFilter.addEventListener('input', filterCases);
}
scheduleFoldControl();
