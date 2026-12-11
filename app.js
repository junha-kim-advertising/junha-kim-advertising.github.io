(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // The team site. Pages, comments, and history all work here, so students never open GitHub.
  // Whether a section is open, read only, or closed comes from course.json, written by the course sync.
  // ---------------------------------------------------------------------------
  const SECTIONS = [
    { id: 'home', title: 'Home', file: 'home.md' },
    { id: 'decisions', title: 'Decision log', file: 'decisions.md' },
    { id: 'brief', title: 'Creative brief', file: 'brief.md' },
    { id: 'milestones', title: 'Weekly milestones', file: 'milestones.md' },
    { id: 'evidence', title: 'Evidence library', file: 'evidence.md' },
    { id: 'ai-log', title: 'AI use log', file: 'ai-log.md' },
    { id: 'meetings', title: 'Meeting log', file: 'meetings.md' },
    { id: 'feedback', title: 'Feedback', file: null },
    { id: 'pitch', title: 'Pitch room', file: 'deck.md' }
  ];
  const UTILITIES = [
    { id: 'tasks', title: 'Tasks and deadlines' },
    { id: 'activity', title: 'Change history' }
  ];
  const STATUS_WORDS = ['Locked', 'Agreed', 'Draft', 'Proposed', 'Open', 'Done', 'Checked', 'Submitted', 'In progress', 'Not started', 'Revisited', 'Kept', 'Revised', 'Killed'];
  const TASK_LABELS = { upcoming: 'Upcoming', open: 'Open', past_due: 'Late work accepted', closed: 'Closed' };
  const FORM_PREFIXES = ['[My name]', '[Name]', '[Decision]', '[Evidence]', '[AI log]', '[Meeting]', '[Current decision]', '[Milestone]'];
  const META = '<!-- site-comment -->';

  const contentEl = document.getElementById('content');
  const headEl = document.getElementById('page-head');
  const toolsEl = document.getElementById('page-tools');
  const navEl = document.getElementById('nav');
  const accountEl = document.getElementById('account');
  const selectionButton = document.getElementById('selection-comment');
  const gh = window.Site.gh;

  const state = {
    course: null,
    threads: [],
    names: {},
    history: { commits: [], tags: [], files: [] },
    lastSeen: 0,
    pageId: 'home',
    perms: { push: false, admin: false },
    pending: [],
    files: {},
    editing: null,
    selection: null,
    skipHash: false,
    studentView: false,
    site: null
  };

  // Pictures and files from the team's repository load through the sign-in, so they work in private repositories.
  DOMPurify.addHook('afterSanitizeAttributes', function (node) {
    if (node.tagName !== 'IMG') return;
    const src = node.getAttribute('src') || '';
    if (src && !/^(https?:|data:|blob:)/i.test(src)) { node.setAttribute('data-repo-src', src.replace(/^\.\//, '')); node.removeAttribute('src'); }
  });
  const blobCache = {};
  function repoBlobUrl(path, ref) {
    const key = (ref || 'main') + ':' + path;
    if (!blobCache[key]) {
      blobCache[key] = gh.readBlob(path, ref).then(function (blob) { return URL.createObjectURL(blob); })
        .catch(function () { delete blobCache[key]; return ''; });
    }
    return blobCache[key];
  }
  function resolveImages(root, ref) {
    root.querySelectorAll('img[data-repo-src]').forEach(function (img) {
      const path = img.getAttribute('data-repo-src');
      img.removeAttribute('data-repo-src');
      img.classList.add('img-loading');
      repoBlobUrl(path, ref).then(function (url) {
        img.classList.remove('img-loading');
        if (url) img.src = url; else img.alt = img.alt || 'This picture could not be loaded.';
      });
    });
  }
  window.Site.resolveImages = resolveImages;

  // The instructor can switch to the student view to see the site exactly as team members do.
  const viewStrip = document.createElement('div');
  viewStrip.id = 'view-strip';
  viewStrip.className = 'view-strip';
  viewStrip.hidden = true;
  headEl.parentNode.insertBefore(viewStrip, headEl);

  marked.setOptions({ breaks: true, gfm: true });

  // ---------- small helpers ----------

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function renderMarkdown(text) { return DOMPurify.sanitize(marked.parse(text || '')); }
  function slugify(text) { return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section'; }
  function fetchJson(path, fallback) {
    return fetch(path, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : fallback; }).catch(function () { return fallback; });
  }
  function storageGet(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function storageSet(key, value) { try { window.localStorage.setItem(key, value); } catch (e) { /* unavailable */ } }
  function timeZone() { return (state.course && state.course.course && state.course.course.timezone) || 'America/New_York'; }
  function formatDateTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('en-US', { timeZone: timeZone(), month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function zoneLabel() {
    return { 'America/New_York': 'Eastern', 'America/Chicago': 'Central', 'America/Denver': 'Mountain', 'America/Phoenix': 'Arizona', 'America/Los_Angeles': 'Pacific' }[timeZone()] || timeZone();
  }
  function applyColor() {
    const color = (state.course && state.course.course && state.course.course.accent_color) || (state.site && state.site.accent_color);
    if (!/^#[0-9a-f]{6}$/i.test(color || '')) return;
    const dark = '#' + [1, 3, 5].map(function (i) { return Math.round(parseInt(color.substr(i, 2), 16) * 0.8).toString(16).padStart(2, '0'); }).join('');
    document.documentElement.style.setProperty('--accent', color);
    document.documentElement.style.setProperty('--accent-dark', dark);
  }
  function describeLocal(value) {
    if (!value) return '';
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/);
    if (!m) return escapeHtml(value);
    const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    if (!m[4]) return escapeHtml(day);
    let hour = Number(m[4]);
    const suffix = hour >= 12 ? 'pm' : 'am';
    hour = hour % 12 === 0 ? 12 : hour % 12;
    return escapeHtml(day + ', ' + hour + ':' + m[5] + ' ' + suffix);
  }
  function toast(message, kind) {
    const el = document.getElementById('toast');
    el.innerHTML = message;
    el.className = 'toast' + (kind ? ' toast-' + kind : '');
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.hidden = true; }, kind === 'bad' ? 10000 : 6000);
  }
  function lockIcon() {
    return '<svg class="lock" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 7V5a4 4 0 1 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7H4Zm1.5 0h5V5a2.5 2.5 0 1 0-5 0v2Z"/></svg>';
  }

  // ---------- modal ----------

  const modalBack = document.getElementById('modal');
  function openModal(title, html) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = html;
    modalBack.hidden = false;
    modalBack.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', closeModal); });
    const first = modalBack.querySelector('textarea, input');
    if (first) first.focus();
  }
  function closeModal() { modalBack.hidden = true; document.getElementById('modal-body').innerHTML = ''; }
  document.getElementById('modal-close').addEventListener('click', closeModal);
  modalBack.addEventListener('click', function (e) { if (e.target === modalBack) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modalBack.hidden) closeModal(); });

  // ---------- course data ----------

  // The course site shows one team at a time, named in the address: ?team=2027sp-nb-peloton
  function teamParam() {
    try { return (new URLSearchParams(window.location.search).get('team') || '').toLowerCase().replace(/[^a-z0-9-]/g, ''); } catch (e) { return ''; }
  }
  function repoInfo() { return { owner: (state.site && state.site.org) || 'owner', repo: teamParam() || 'repo' }; }
  function courseHome() { return window.location.origin + window.location.pathname; }
  function siteUrl(hash) { return courseHome() + '?team=' + encodeURIComponent(teamParam()) + (hash || ''); }
  function instructor() { return (state.course && state.course.course && state.course.course.instructor) || { username: '', display: 'Instructor' }; }
  function members() { return (state.course && state.course.members) || []; }
  function me() { const u = gh.user(); return u ? u.login : ''; }
  function isInstructorAccount() { const u = me(); return !!u && u.toLowerCase() === String(instructor().username || '').toLowerCase(); }
  function isInstructor() { return isInstructorAccount() && !state.studentView; }
  function inStudentView() { return isInstructorAccount() && state.studentView; }
  function canWrite() { return gh.signedIn() && (state.perms.push || state.perms.admin); }

  function displayName(username) {
    if (!username) return 'Unknown';
    const lower = username.toLowerCase();
    const inst = instructor();
    if (inst.username && inst.username.toLowerCase() === lower) return inst.display || username;
    const chosen = Object.keys(state.names).find(function (k) { return k.toLowerCase() === lower; });
    if (chosen && state.names[chosen]) return state.names[chosen];
    const member = members().find(function (m) { return m.username && m.username.toLowerCase() === lower; });
    return member && member.display ? member.display : username;
  }
  function nameOf(value) { return /^@[\w-]+$/.test(String(value || '').trim()) ? displayName(String(value).trim().slice(1)) : String(value || ''); }

  function sectionStatus(sectionId) {
    const entry = ((state.course && state.course.sections) || []).find(function (s) { return s.id === sectionId; });
    return entry ? entry.status : 'open';
  }
  function tasks() { return (state.course && state.course.tasks) || []; }
  function taskForFile(file) { return tasks().find(function (t) { return t.file === file; }) || null; }
  function milestoneTasks() {
    return tasks().filter(function (t) { return t.section === 'milestones'; }).sort(function (a, b) { return a.file.localeCompare(b.file); });
  }
  function sectionForPage(pageId) {
    if (/^week\d+$/.test(pageId)) return 'milestones';
    const match = SECTIONS.find(function (s) { return s.id === pageId; });
    if (match) return match.id;
    const task = taskForFile(pageId + '.md');
    return task ? task.section : null;
  }
  function pageTitleFor(pageId) {
    const section = SECTIONS.concat(UTILITIES).find(function (s) { return s.id === pageId; });
    if (section) return section.title;
    const task = taskForFile(pageId + '.md');
    if (task) return task.title;
    const week = pageId.match(/^week(\d+)$/);
    return week ? 'Week ' + Number(week[1]) : pageId;
  }
  function knownFile(file) {
    if (state.files[file]) return state.files[file].exists;
    const files = state.history.files || [];
    return files.length === 0 || files.indexOf(file) !== -1;
  }
  // A page can be edited when its section is open and, if a task owns it, the task is open.
  function pageOpen(pageId, file) {
    const sectionId = sectionForPage(pageId);
    if (sectionId && sectionStatus(sectionId) !== 'open') return false;
    const task = taskForFile(file);
    return !(task && !task.editable);
  }
  function currentWeek() {
    const open = milestoneTasks().filter(function (t) { return t.status === 'open' || t.status === 'past_due'; });
    const t = open[open.length - 1];
    const m = t && t.file.match(/^week(\d+)\.md$/);
    return m ? String(Number(m[1])) : '';
  }
  window.Site.app = { nameOf: nameOf, currentWeek: currentWeek };

  // On time or late: compares each student change to the task page with the deadline.
  function submission(task) {
    const due = task && task.due_at ? Date.parse(task.due_at) : null;
    if (!due) return null;
    const inst = String(instructor().username || '').toLowerCase();
    const commits = (state.history.commits || []).filter(function (c) {
      return (c.files || []).indexOf(task.file) !== -1 && !/\(sync\)$/.test(c.message || '') && String(c.login || '').toLowerCase() !== inst;
    });
    return {
      due: due,
      past: Date.now() > due,
      before: commits.filter(function (c) { return Date.parse(c.date) <= due; }),
      after: commits.filter(function (c) { return Date.parse(c.date) > due; })
    };
  }
  function isLateCommit(c) {
    if (/\(sync\)$/.test(c.message || '')) return false;
    return tasks().some(function (t) { return t.due_at && (c.files || []).indexOf(t.file) !== -1 && Date.parse(c.date) > Date.parse(t.due_at); });
  }

  // ---------- loading pages ----------

  // Signed-in people read straight from the repository, so a saved change shows at once.
  function loadFile(file, ref) {
    if (ref || gh.signedIn()) {
      return gh.readFile(file, ref).then(function (result) {
        if (!ref) state.files[file] = { exists: !!result, text: result ? result.text : null, sha: result ? result.sha : null };
        return result;
      }).catch(function () { return ref ? null : loadPublished(file); });
    }
    return loadPublished(file);
  }
  function loadPublished(file) {
    return fetch(file, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.text().then(function (t) { return { text: t, sha: null }; }) : null; })
      .catch(function () { return null; });
  }

  // ---------- comment threads ----------

  function splitBody(body) {
    body = String(body || '');
    const at = body.indexOf(META);
    if (at !== -1) {
      const meta = body.slice(at);
      return { text: body.slice(0, at).trim(), quote: meta.split('\n').filter(function (l) { return l.indexOf('> ') === 0; }).map(function (l) { return l.slice(2); }).join('\n') };
    }
    const cleaned = body.replace(/<!--[\s\S]*?-->/g, '').replace(/^cc( @[\w-]+)+\s*$/gm, '').trim();
    const lines = cleaned.split('\n');
    const quote = [];
    while (lines.length && /^>/.test(lines[0])) quote.push(lines.shift().replace(/^>\s?/, ''));
    return { text: lines.join('\n').trim(), quote: quote.join('\n') };
  }

  function anchorOf(body) { const m = String(body || '').match(/<!--\s*anchor:\s*([^\s>]+)\s*-->/); return m ? m[1] : ''; }

  function buildThreads(issues, comments) {
    const allowed = new Set([instructor().username].concat(members().map(function (m) { return m.username; })).filter(Boolean).map(function (u) { return u.toLowerCase(); }));
    const ok = function (user) { return user && allowed.has(String(user.login).toLowerCase()); };
    const all = issues.filter(function (i) { return !i.pull_request && ok(i.user); });
    const isForm = function (i) { return FORM_PREFIXES.some(function (p) { return i.title.indexOf(p) === 0; }); };
    const names = {};
    all.slice().sort(function (a, b) { return a.created_at.localeCompare(b.created_at); }).forEach(function (i) {
      if (i.title.indexOf('[My name]') === 0 || i.title.indexOf('[Name]') === 0) {
        const m = String(i.body || '').match(/### Name to show\s*\n+(.+)/);
        if (m && m[1].trim() && m[1].trim() !== '_No response_') names[i.user.login] = m[1].trim().slice(0, 60);
      }
    });
    const formNumbers = new Set(all.filter(isForm).map(function (i) { return i.number; }));
    const replies = {};
    comments.forEach(function (c) {
      if (!ok(c.user)) return;
      const number = Number(c.issue_url.split('/').pop());
      if (formNumbers.has(number)) return;
      (replies[number] = replies[number] || []).push({ id: c.id, author: c.user.login, created: c.created_at, edited: c.updated_at !== c.created_at, body: c.body || '' });
    });
    const threads = all.filter(function (i) { return !isForm(i) && String(i.body || '').indexOf('<!-- deleted -->') === -1; }).map(function (i) {
      return { number: i.number, title: i.title, state: i.state, author: i.user.login, created: i.created_at, updated: i.updated_at, edited: false,
        body: i.body || '', anchor: anchorOf(i.body), comments: (replies[i.number] || []).sort(function (a, b) { return a.created.localeCompare(b.created); }) };
    }).sort(function (a, b) { return b.updated.localeCompare(a.updated); });
    return { threads: threads, names: names };
  }

  function reloadThreads() {
    if (!gh.signedIn()) return Promise.resolve();
    return Promise.all([gh.issues(), gh.issueComments()]).then(function (r) {
      const built = buildThreads(r[0], r[1]);
      state.threads = built.threads;
      Object.assign(state.names, built.names);
    }).catch(function () { /* keep the published copy */ });
  }

  function threadsFor(pageId) { return state.threads.filter(function (t) { return t.anchor && t.anchor.split('#')[0] === pageId; }); }
  function isNew(iso) { return state.lastSeen && iso && Date.parse(iso) > state.lastSeen; }
  function threadIsNew(t) { return isNew(t.created) || (t.comments || []).some(function (c) { return isNew(c.created); }); }
  function canManage(author) { return gh.signedIn() && (isInstructor() || String(author).toLowerCase() === me().toLowerCase()); }

  function mentionLine() {
    const names = members().map(function (m) { return m.username; }).filter(Boolean);
    if (instructor().username) names.push(instructor().username);
    const unique = Array.from(new Set(names)).filter(function (u) { return u.toLowerCase() !== me().toLowerCase(); });
    return unique.length ? 'cc ' + unique.map(function (u) { return '@' + u; }).join(' ') : '';
  }

  function threadBody(text, anchor, quote, withMentions) {
    const parts = [text.trim(), '', META, '<!-- anchor: ' + anchor + ' -->'];
    if (quote) parts.push(quote.split('\n').map(function (l) { return '> ' + l; }).join('\n'));
    const page = anchor.split('#');
    parts.push('', 'Open on the team site: ' + siteUrl('#' + page[0] + (page[1] && page[1] !== page[0] ? '/' + page[1] : '')));
    if (withMentions) { const m = mentionLine(); if (m) parts.push(m); }
    return parts.join('\n');
  }

  function postHtml(kind, id, author, created, body, edited, threadNumber) {
    const parts = splitBody(body);
    const actions = canManage(author) ? '<span class="post-actions"><button type="button" class="linkish" data-op="edit-' + kind + '" data-id="' + id + '" data-thread="' + threadNumber + '">Edit</button>' +
      '<button type="button" class="linkish danger" data-op="delete-' + kind + '" data-id="' + id + '" data-thread="' + threadNumber + '">Delete</button></span>' : '';
    return '<div class="post" data-post="' + kind + '-' + id + '"><div class="post-meta"><strong>' + escapeHtml(displayName(author)) + '</strong> ' +
      '<span class="muted">' + escapeHtml(formatDateTime(created)) + (edited ? ', edited' : '') + '</span>' +
      (isNew(created) ? ' <span class="badge badge-new">New</span>' : '') + actions + '</div>' +
      (parts.quote ? '<blockquote class="post-quote">' + escapeHtml(parts.quote) + '</blockquote>' : '') +
      '<div class="post-body">' + renderMarkdown(parts.text) + '</div></div>';
  }

  function threadHtml(t) {
    const resolved = t.state === 'closed';
    let html = '<div class="thread' + (resolved ? ' resolved' : '') + '" data-thread="' + t.number + '"><div class="thread-head">' +
      (resolved ? '<span class="badge badge-done">Resolved</span>' : '<span class="badge badge-open">Open</span>') +
      (threadIsNew(t) ? '<span class="badge badge-new">New</span>' : '') + '<span class="thread-actions">';
    if (canManage(t.author) || isInstructor()) {
      html += '<button type="button" class="linkish" data-op="' + (resolved ? 'reopen' : 'resolve') + '" data-thread="' + t.number + '">' + (resolved ? 'Reopen' : 'Mark resolved') + '</button>';
    }
    if (isInstructor()) html += '<button type="button" class="linkish danger" data-op="delete-thread" data-thread="' + t.number + '">Delete thread</button>';
    html += '</span></div>' + postHtml('thread', t.number, t.author, t.created, t.body, t.edited, t.number);
    (t.comments || []).forEach(function (c) { html += '<div class="reply">' + postHtml('reply', c.id, c.author, c.created, c.body, c.edited, t.number) + '</div>'; });
    if (canWrite()) {
      html += '<div class="composer reply-composer"><textarea rows="2" placeholder="Write a reply"></textarea>' +
        '<button type="button" class="button small primary" data-op="reply" data-thread="' + t.number + '">Reply</button></div>';
    }
    return html + '</div>';
  }

  function composerHtml(anchor, label) {
    if (canWrite()) {
      return '<div class="composer"><textarea rows="2" placeholder="Write a comment about ' + escapeHtml(label) + '"></textarea>' +
        '<button type="button" class="button small primary" data-op="new-thread" data-anchor="' + escapeHtml(anchor) + '" data-label="' + escapeHtml(label) + '">Post comment</button></div>';
    }
    return signInPrompt('to comment');
  }

  function signInPrompt(purpose) {
    if (!gh.available()) return '<p class="muted small">Commenting on the site is being set up.</p>';
    if (gh.signedIn()) return '<p class="muted small">You are signed in as ' + escapeHtml(displayName(me())) + ', who is not a member of this team.</p>';
    return '<p><button type="button" class="button small" data-op="sign-in">Sign in ' + escapeHtml(purpose) + '</button></p>';
  }

  // One handler for every comment button on the page.
  function onCommentClick(event) {
    const button = event.target.closest('[data-op]');
    if (!button || button.disabled) return;
    const op = button.dataset.op;
    const thread = state.threads.find(function (t) { return String(t.number) === String(button.dataset.thread); });
    if (op === 'sign-in') { gh.signIn(window.location.hash); return; }
    if (op === 'new-thread') {
      const box = button.parentNode.querySelector('textarea');
      if (!box.value.trim()) { box.focus(); return; }
      createThread(button.dataset.anchor, button.dataset.label, box.value, '', button);
    } else if (op === 'reply') {
      const box = button.parentNode.querySelector('textarea');
      if (!box.value.trim()) { box.focus(); return; }
      busy(button, gh.addComment(thread.number, box.value.trim() + '\n\n' + META + '\nOpen on the team site: ' + siteUrl(window.location.hash)));
    } else if (op === 'resolve' || op === 'reopen') {
      busy(button, gh.updateIssue(thread.number, op === 'resolve' ? { state: 'closed', state_reason: 'completed' } : { state: 'open' }));
    } else if (op === 'delete-thread') {
      confirmModal('Delete this thread?', 'It disappears from the site for everyone. The course keeps a private record.', 'Delete', function () {
        busy(button, gh.updateIssue(thread.number, { title: 'Deleted comment', body: '<!-- deleted -->', state: 'closed', state_reason: 'not_planned' }));
      });
    } else if (op === 'delete-reply') {
      confirmModal('Delete this reply?', 'It disappears from the site for everyone.', 'Delete', function () { busy(button, gh.deleteComment(button.dataset.id)); });
    } else if (op === 'edit-thread' || op === 'edit-reply') {
      const target = op === 'edit-thread' ? thread : (thread.comments || []).find(function (c) { return String(c.id) === String(button.dataset.id); });
      const parts = splitBody(target.body);
      openModal('Edit comment', '<textarea id="edit-text" rows="5" class="wide-input">' + escapeHtml(parts.text) + '</textarea>' +
        '<div class="modal-actions"><button type="button" class="button" data-close>Cancel</button><button type="button" class="button primary" id="edit-save">Save</button></div>');
      document.getElementById('edit-save').addEventListener('click', function () {
        const text = document.getElementById('edit-text').value.trim();
        if (!text) return;
        const save = op === 'edit-thread' ? gh.updateIssue(thread.number, { body: threadBody(text, thread.anchor, parts.quote, false) })
          : gh.editComment(target.id, text + '\n\n' + META + '\nOpen on the team site: ' + siteUrl(window.location.hash));
        closeModal();
        busy(button, save);
      });
    }
  }

  function busy(button, promise) {
    button.disabled = true;
    const label = button.textContent;
    button.textContent = 'Saving...';
    return promise.then(reloadThreads).then(function () { rerender(); }).catch(function (error) {
      button.disabled = false; button.textContent = label;
      toast(escapeHtml(error.message || 'That did not work. Try again.'), 'bad');
      if (!gh.signedIn()) renderAccount();
    });
  }

  function createThread(anchor, label, text, quote, button) {
    const title = 'Comment: ' + pageTitleFor(anchor.split('#')[0]) + ' > ' + label;
    const work = gh.createIssue(title, threadBody(text, anchor, quote, true));
    if (button) return busy(button, work);
    return work.then(reloadThreads).then(rerender);
  }

  function confirmModal(title, text, action, onYes) {
    openModal(title, '<p>' + escapeHtml(text) + '</p><div class="modal-actions"><button type="button" class="button" data-close>Cancel</button>' +
      '<button type="button" class="button primary" id="confirm-yes">' + escapeHtml(action) + '</button></div>');
    document.getElementById('confirm-yes').addEventListener('click', function () { closeModal(); onYes(); });
  }

  function commentModal(anchor, label, quote) {
    if (!canWrite()) { if (gh.available() && !gh.signedIn()) gh.signIn(window.location.hash); return; }
    openModal('Comment on ' + label, (quote ? '<blockquote class="post-quote">' + escapeHtml(quote) + '</blockquote>' : '') +
      '<textarea id="new-comment" rows="4" class="wide-input" placeholder="Write your comment"></textarea>' +
      '<p class="muted small">Your team and the instructor get an email about it.</p>' +
      '<div class="modal-actions"><button type="button" class="button" data-close>Cancel</button><button type="button" class="button primary" id="post-comment">Post comment</button></div>');
    document.getElementById('post-comment').addEventListener('click', function () {
      const text = document.getElementById('new-comment').value.trim();
      if (!text) return;
      this.disabled = true; this.textContent = 'Posting...';
      createThread(anchor, label, text, quote, null).then(function () { closeModal(); toast('Comment posted.'); })
        .catch(function (error) { closeModal(); toast(escapeHtml(error.message), 'bad'); });
    });
  }

  function attachCommentBars(pageId) {
    const threads = threadsFor(pageId);
    const used = {};
    const anchorsOnPage = {};
    contentEl.querySelectorAll('h1, h2, h3').forEach(function (heading) {
      let slug = slugify(heading.textContent);
      if (used[slug]) { used[slug] += 1; slug = slug + '-' + used[slug]; } else { used[slug] = 1; }
      heading.id = slug;
      const anchor = pageId + '#' + slug;
      anchorsOnPage[anchor] = true;
      const here = threads.filter(function (t) { return t.anchor === anchor; });
      const openCount = here.filter(function (t) { return t.state !== 'closed'; }).length;
      const label = heading.textContent.trim();
      const bar = document.createElement('div');
      bar.className = 'comment-bar';
      bar.innerHTML = '<button type="button" class="comment-toggle' + (openCount ? ' has-open' : '') + '">' +
        (here.length ? 'Comments (' + openCount + ' open, ' + here.length + ' total)' : 'Comment') + '</button>';
      const panel = document.createElement('div');
      panel.className = 'comment-panel';
      panel.hidden = openCount === 0;
      panel.innerHTML = here.map(threadHtml).join('') + composerHtml(anchor, label);
      bar.firstChild.addEventListener('click', function () { panel.hidden = !panel.hidden; if (!panel.hidden) { const t = panel.querySelector('.composer textarea'); if (t && !here.length) t.focus(); } });
      heading.insertAdjacentElement('afterend', bar);
      bar.insertAdjacentElement('afterend', panel);
      heading.dataset.anchor = anchor;
    });
    const pageAnchor = pageId + '#' + pageId;
    const pageLevel = threads.filter(function (t) { return t.anchor === pageAnchor && !anchorsOnPage[pageAnchor]; });
    if (pageLevel.length) {
      const top = document.createElement('div');
      top.className = 'page-threads';
      top.innerHTML = '<h3>Comments on the whole page</h3>' + pageLevel.map(threadHtml).join('');
      contentEl.insertBefore(top, contentEl.firstChild);
      anchorsOnPage[pageAnchor] = true;
    }
    const orphans = threads.filter(function (t) { return !anchorsOnPage[t.anchor]; });
    if (orphans.length) {
      const box = document.createElement('div');
      box.className = 'orphan-threads';
      box.innerHTML = '<h3>Comments on parts of this page that have since changed</h3>' + orphans.map(threadHtml).join('');
      contentEl.appendChild(box);
    }
  }

  function nearestHeading(node) {
    const headings = Array.prototype.slice.call(contentEl.querySelectorAll('h1, h2, h3'));
    let found = headings[0] || null;
    headings.forEach(function (h) { if (h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found = h; });
    return found;
  }

  function setupSelectionComments() {
    document.addEventListener('mouseup', function (event) {
      if (event.target === selectionButton) return;
      window.setTimeout(function () {
        const selection = window.getSelection();
        const text = selection ? selection.toString().trim() : '';
        if (!text || !contentEl.contains(selection.anchorNode) || !contentEl.dataset.commentable || state.editing) { selectionButton.hidden = true; return; }
        const heading = nearestHeading(selection.anchorNode);
        if (!heading || !heading.dataset.anchor) { selectionButton.hidden = true; return; }
        state.selection = { anchor: heading.dataset.anchor, label: heading.textContent.trim(), quote: text.length > 400 ? text.slice(0, 400) + '...' : text };
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        selectionButton.style.top = (window.scrollY + rect.bottom + 6) + 'px';
        selectionButton.style.left = (window.scrollX + rect.left) + 'px';
        selectionButton.hidden = false;
      }, 10);
    });
    selectionButton.addEventListener('click', function () {
      if (!state.selection) return;
      selectionButton.hidden = true;
      commentModal(state.selection.anchor, state.selection.label, state.selection.quote);
    });
  }

  // ---------- sidebar ----------

  function buildNav() {
    const course = state.course || {};
    const team = course.team || {};
    document.getElementById('team-name').textContent = team.name || 'Team site';
    document.getElementById('team-meta').textContent = [team.brand, team.campus, team.semester].filter(Boolean).join(', ');
    document.getElementById('course-title').textContent = (course.course && course.course.title) || 'Agency Project';
    const openThreads = state.threads.filter(function (t) { return t.state !== 'closed'; }).length;
    let html = '<ul>';
    SECTIONS.forEach(function (section, index) {
      const status = sectionStatus(section.id);
      let extra = '';
      if (status === 'closed') extra = '<span class="nav-state" title="Closed">' + lockIcon() + '</span>';
      else if (status === 'readonly') extra = '<span class="nav-state" title="Read only">' + lockIcon() + '</span>';
      if (section.id === 'feedback' && openThreads) extra += '<span class="nav-count">' + openThreads + '</span>';
      html += '<li><a href="#' + section.id + '" data-page="' + section.id + '" class="' + (status === 'closed' ? 'is-closed' : '') + '">' +
        '<span class="nav-num">' + (index + 1) + '</span><span class="nav-label">' + escapeHtml(section.title) + '</span>' + extra + '</a></li>';
      if (section.id === 'milestones') {
        milestoneTasks().forEach(function (t) {
          const id = t.file.replace(/\.md$/, '');
          html += '<li class="nav-sub"><a href="#' + id + '" data-page="' + id + '"><span class="nav-num"></span><span class="nav-label">' + escapeHtml(t.title) + '</span></a></li>';
        });
      }
    });
    html += '</ul><div class="nav-divider"></div><ul>';
    UTILITIES.forEach(function (u) {
      html += '<li><a href="#' + u.id + '" data-page="' + u.id + '"><span class="nav-num"></span><span class="nav-label">' + escapeHtml(u.title) + '</span></a></li>';
    });
    navEl.innerHTML = html + '</ul>';
  }

  function markActive(pageId) {
    navEl.querySelectorAll('a').forEach(function (link) {
      link.classList.toggle('active', link.dataset.page === pageId);
      link.classList.toggle('active-parent', link.dataset.page !== pageId && link.dataset.page === sectionForPage(pageId) && /^week\d+$/.test(pageId));
    });
  }

  function renderAccount() {
    if (!gh.available()) { accountEl.innerHTML = ''; return; }
    if (!gh.signedIn()) {
      accountEl.innerHTML = '<button type="button" class="button primary block" id="sign-in">Sign in to edit and comment</button>' +
        '<p class="muted small">Team members sign in once with their GitHub account.</p>';
      document.getElementById('sign-in').addEventListener('click', function () { gh.signIn(window.location.hash); });
      return;
    }
    const u = gh.user();
    accountEl.innerHTML = '<div class="account-row">' + (u.avatar ? '<img src="' + escapeHtml(u.avatar) + '&s=64" alt="">' : '') +
      '<div><div class="account-name">' + escapeHtml(displayName(u.login)) + (inStudentView() ? ' <span class="account-tag">student view</span>' : '') + '</div>' +
      '<div class="account-links">' + (canWrite() ? '<button type="button" class="linkish" id="change-name">Change my name</button>' : '<span class="muted small">Not on this team</span>') +
      '<button type="button" class="linkish" id="sign-out">Sign out</button></div></div></div>' +
      (isInstructorAccount() ? '<button type="button" class="button block view-switch" data-view-switch>' + (state.studentView ? 'Back to instructor view' : 'See as student') + '</button>' +
        '<a class="account-all" href="' + escapeHtml(courseHome()) + '?all">All teams</a>' : '');
    document.getElementById('sign-out').addEventListener('click', function () {
      if (state.editing && state.editing.editor.changed && !window.confirm('Sign out and lose your unsaved changes?')) return;
      gh.signOut(); state.editing = null;
      window.location.href = courseHome();
    });
    const change = document.getElementById('change-name');
    if (change) change.addEventListener('click', nameModal);
  }

  function renderViewStrip() {
    const on = inStudentView();
    viewStrip.hidden = !on;
    viewStrip.innerHTML = on ? '<span><strong>Student view.</strong> This is what team members see. Anything you save is still saved under your name.</span>' +
      '<button type="button" class="button small" data-view-switch>Back to instructor view</button>' : '';
  }

  function switchView() {
    if (!isInstructorAccount()) return;
    if (state.editing && state.editing.editor.changed) { toast('Save or cancel your changes first.', 'warn'); return; }
    if (state.editing) finishEdit();
    state.studentView = !state.studentView;
    storageSet('student-view', state.studentView ? '1' : '');
    renderAccount();
    renderViewStrip();
    rerender();
    toast(state.studentView ? 'You are now seeing the site as a student.' : 'Back to the instructor view.');
  }

  function nameModal() {
    openModal('Your name on this site', '<p>This name appears next to your comments and changes. Use the name you go by in class, for example Maya L.</p>' +
      '<input type="text" id="name-input" class="wide-input" maxlength="60" value="' + escapeHtml(state.names[me()] || '') + '">' +
      '<div class="modal-actions"><button type="button" class="button" data-close>Cancel</button><button type="button" class="button primary" id="name-save">Save</button></div>');
    document.getElementById('name-save').addEventListener('click', function () {
      const name = document.getElementById('name-input').value.trim();
      if (!name) return;
      this.disabled = true;
      gh.createIssue('[Name] ' + name, '### Name to show\n\n' + name + '\n\n' + META).then(function (issue) {
        return gh.updateIssue(issue.number, { state: 'closed', state_reason: 'completed' });
      }).then(function () {
        state.names[me()] = name;
        closeModal(); renderAccount(); rerender(); toast('Saved. The site now shows you as ' + escapeHtml(name) + '.');
      }).catch(function (error) { closeModal(); toast(escapeHtml(error.message), 'bad'); });
    });
  }

  // ---------- page header: breadcrumbs, previous and next, actions ----------

  function pagerLinks(pageId) {
    const list = milestoneTasks();
    const index = list.findIndex(function (t) { return t.file === pageId + '.md'; });
    if (index === -1) return '';
    const prev = list[index - 1], next = list[index + 1];
    return '<div class="pager">' +
      (prev ? '<a href="#' + prev.file.replace(/\.md$/, '') + '">&larr; ' + escapeHtml(prev.title) + '</a>' : '<span></span>') +
      (next ? '<a href="#' + next.file.replace(/\.md$/, '') + '">' + escapeHtml(next.title) + ' &rarr;</a>' : '<span></span>') + '</div>';
  }

  function setHead(crumbs, actions, pager) {
    let html = '';
    if (crumbs && crumbs.length > 1) {
      html += '<nav class="crumbs" aria-label="You are here">' + crumbs.map(function (c, i) {
        return i < crumbs.length - 1 ? '<a href="' + c.href + '">' + escapeHtml(c.label) + '</a><span class="crumb-sep">&rsaquo;</span>' : '<span>' + escapeHtml(c.label) + '</span>';
      }).join('') + '</nav>';
    }
    if (pager) html += pager;
    if (actions) html += '<div class="action-bar">' + actions + '</div>';
    headEl.innerHTML = html;
    headEl.hidden = !html;
  }

  function crumbsFor(pageId) {
    const section = sectionForPage(pageId);
    if (section && section !== pageId) {
      return [{ label: pageTitleFor(section), href: '#' + section }, { label: pageTitleFor(pageId) }];
    }
    return [{ label: pageTitleFor(pageId) }];
  }

  function pendingFor(file) {
    return state.pending.filter(function (p) { return p.head && p.head.ref.indexOf('site/') === 0 && p.title.indexOf('(' + file + ')') !== -1; });
  }

  function statusBanner(status, task) {
    if (status === 'readonly') return '<div class="banner banner-locked">' + lockIcon() + ' Read only. Your instructor has locked this section.</div>';
    if (task && !task.editable) {
      const label = TASK_LABELS[task.status] || task.status;
      const when = task.status === 'upcoming' ? ' It opens ' + describeLocal(task.opens) + '.' : '';
      return '<div class="banner banner-locked">' + lockIcon() + ' This task is ' + escapeHtml(label.toLowerCase()) + '.' + when + '</div>';
    }
    if (task && task.status === 'past_due') {
      return '<div class="banner banner-late">The deadline passed ' + describeLocal(task.due) + '. Late work is accepted until ' +
        (task.late_until ? describeLocal(task.late_until) : 'the instructor closes the task') + '. Anything saved now is marked late.</div>';
    }
    if (task && task.due) return '<div class="banner banner-task">Due ' + describeLocal(task.due) + '.' + (task.instructions ? ' ' + escapeHtml(task.instructions) : '') + '</div>';
    return '';
  }

  function lateBanner(task, pageId) {
    const sub = submission(task);
    if (!sub || !sub.past || !sub.after.length) return '';
    const last = sub.after[0];
    const tag = (state.history.tags || []).find(function (t) { return t.name === 'snapshot-' + task.id; });
    return '<div class="banner banner-late"><span class="badge badge-late">Submitted late</span> Changed after the deadline. Last change ' +
      escapeHtml(formatDateTime(last.date)) + ' by ' + escapeHtml(displayName(last.login || last.name)) + '.' +
      (tag ? ' <a href="#' + pageId + '@' + encodeURIComponent(tag.name) + '">See the version at the deadline</a>' : '') + '</div>';
  }

  function pendingBanner(file) {
    const waiting = pendingFor(file);
    if (!waiting.length) return '';
    const dashboard = 'https://' + repoInfo().owner.toLowerCase() + '.github.io/course-admin/';
    return '<div class="banner banner-pending">' + waiting.length + ' saved change' + (waiting.length === 1 ? ' is' : 's are') +
      ' waiting for the instructor to approve, because this page is locked.' +
      (isInstructor() ? ' <a href="' + dashboard + '" target="_blank" rel="noopener">Review in the course dashboard</a>' : '') + '</div>';
  }

  function closedView(sectionId) {
    setHead(crumbsFor(sectionId), '', '');
    contentEl.innerHTML = '<h1>' + escapeHtml(pageTitleFor(sectionId)) + '</h1><div class="closed-card">' + lockIcon() +
      '<p><strong>This section is closed for now.</strong></p><p>Your instructor will open it when the class reaches it. You can see it in the menu so you know it is coming.</p></div>';
    delete contentEl.dataset.commentable;
    toolsEl.innerHTML = '';
  }

  // ---------- making pages readable ----------

  function enhance(root, ref) {
    root.querySelectorAll('a[href]').forEach(function (link) {
      const href = link.getAttribute('href');
      const local = href.match(/^(?:\.\/)?([a-z0-9-]+)\.md(#[a-z0-9-]+)?$/i);
      if (local) link.setAttribute('href', '#' + local[1].toLowerCase() + (local[2] ? '/' + local[2].slice(1) : ''));
      else if (/^https?:\/\//i.test(href)) { link.setAttribute('target', '_blank'); link.setAttribute('rel', 'noopener'); }
      else if (!/^(#|mailto:)/i.test(href)) {
        // A file kept in the team's repository, such as a PDF. It opens once loaded through the sign-in.
        link.removeAttribute('href');
        link.classList.add('repo-file');
        repoBlobUrl(href.replace(/^\.\//, ''), ref).then(function (url) { if (url) { link.href = url; link.target = '_blank'; link.rel = 'noopener'; } });
      }
    });
    resolveImages(root, ref);
    const statusCells = [];
    root.querySelectorAll('table').forEach(function (table) {
      const headers = Array.prototype.map.call(table.querySelectorAll('thead th'), function (th) { return th.textContent.trim().toLowerCase(); });
      table.querySelectorAll('tbody tr').forEach(function (row) {
        Array.prototype.forEach.call(row.children, function (cell, i) {
          if (headers[i] === 'status' || headers[i] === 'decision') statusCells.push(cell);
        });
        if (row.children.length === 2 && row.children[0].textContent.trim().toLowerCase() === 'status') statusCells.push(row.children[1]);
      });
    });
    statusCells.forEach(function (cell) {
      if (cell.children.length > 0) return;
      const text = cell.textContent.trim();
      const word = STATUS_WORDS.find(function (w) { return text === w || text.indexOf(w + ',') === 0 || text.indexOf(w + ' ') === 0; });
      if (!word) return;
      const badge = document.createElement('span');
      badge.className = 'badge badge-' + word.toLowerCase().replace(/\s+/g, '-');
      badge.textContent = word;
      const rest = text.slice(word.length).replace(/^,\s*/, ' ');
      cell.textContent = '';
      cell.appendChild(badge);
      if (rest.trim()) cell.appendChild(document.createTextNode(rest));
    });
    root.querySelectorAll('td, p, li').forEach(function (el) {
      if (el.children.length || !/@[A-Za-z0-9-]+/.test(el.textContent)) return;
      el.innerHTML = escapeHtml(el.textContent).replace(/@([A-Za-z0-9-]+)/g, function (m, user) {
        const name = displayName(user);
        return name === user ? m : '<span class="person">' + escapeHtml(name) + '</span>';
      });
    });
    root.querySelectorAll('table').forEach(function (table) {
      const wrap = document.createElement('div');
      wrap.className = 'table-wrap';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(table);
    });
  }

  // ---------- page views ----------

  function renderFilePage(pageId, scrollTo, ref) {
    const file = pageId === 'pitch' ? 'deck.md' : pageId + '.md';
    const sectionId = sectionForPage(pageId);
    const status = sectionId ? sectionStatus(sectionId) : 'open';
    if (status === 'closed' && !ref) { closedView(sectionId); return Promise.resolve(); }
    const task = taskForFile(file);
    contentEl.innerHTML = '<p class="muted">Loading...</p>';
    return loadFile(file, ref).then(function (result) {
      if (ref) return frozenView(pageId, file, result, ref);
      if (!result) return startView(pageId, file, task);
      const open = pageOpen(pageId, file);
      const editable = open && canWrite();
      let actions = '';
      if (editable) actions += '<button type="button" class="button primary" data-head="edit">' + (pageId === 'pitch' ? 'Edit slides' : 'Edit this page') + '</button>';
      else if (open && !gh.available()) actions += '<span class="tool-locked">Editing turns on once sign-in is set up for this course.</span>';
      else if (open && gh.available() && !gh.signedIn()) actions += '<button type="button" class="button primary" data-head="sign-in">Sign in to edit</button>';
      else if (!open) actions += '<span class="tool-locked">' + lockIcon() + ' Editing is locked</span>';
      if (pageId === 'pitch') actions += '<a class="button" href="present.html?team=' + encodeURIComponent(teamParam()) + '&v=' + Date.now() + '" target="_blank" rel="noopener">Present the deck</a>';
      if (gh.available()) actions += '<button type="button" class="button" data-head="comment">Comment on this page</button>';
      actions += '<a class="button" href="#history/' + pageId + '">Page history</a>';
      setHead(crumbsFor(pageId), actions, pagerLinks(pageId));
      let prefix = statusBanner(status, task) + lateBanner(task, pageId) + pendingBanner(file);
      if (pageId === 'home') prefix += homePanel();
      if (pageId === 'pitch') contentEl.innerHTML = prefix + pitchBody();
      else contentEl.innerHTML = prefix + renderMarkdown(result.text);
      if (pageId === 'milestones') insertMilestoneList();
      showTaskDue(contentEl, task);
      enhance(contentEl);
      contentEl.dataset.commentable = '1';
      attachCommentBars(pageId);
      document.title = pageTitleFor(pageId) + ' | ' + ((state.course && state.course.team && state.course.team.name) || 'Team site');
      wireHead(pageId, file, result);
      toolsEl.innerHTML = pagerLinks(pageId) + '<p class="tool-note">Select any text on the page to comment on that exact passage.</p>';
      if (scrollTo) { const target = document.getElementById(scrollTo); if (target) target.scrollIntoView(); }
    });
  }

  // The Due line on a page always shows the deadline set in the course dashboard, never typed text.
  function dueText(task) { return task && task.due ? describeLocal(task.due) + ' ' + zoneLabel() : ''; }
  function showTaskDue(root, task) {
    const text = dueText(task);
    if (!text) return;
    root.querySelectorAll('tr').forEach(function (row) {
      const cells = row.children;
      if (cells.length === 2 && cells[0].textContent.trim().toLowerCase() === 'due') cells[1].innerHTML = text;
    });
  }

  function wireHead(pageId, file, result) {
    headEl.querySelectorAll('[data-head]').forEach(function (b) {
      b.addEventListener('click', function () {
        const what = b.dataset.head;
        if (what === 'sign-in') gh.signIn(window.location.hash);
        else if (what === 'comment') commentModal(pageId + '#' + pageId, 'the whole page', '');
        else if (what === 'edit') startEdit(pageId, file, result.text, result.sha, false);
        else if (what === 'start') startEdit(pageId, file, result.text, null, true);
      });
    });
  }

  function startView(pageId, file, task) {
    const editable = pageOpen(pageId, file) && canWrite();
    const week = pageId.match(/^week(\d+)$/);
    const title = (week ? 'Week ' + Number(week[1]) + '. ' : '') + (task ? task.title : pageTitleFor(pageId));
    return fetch('milestone-template.md', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.text() : '# Milestone\n'; }).catch(function () { return '# Milestone\n'; })
      .then(function (template) {
        const filled = template.replace(/^# .*$/m, '# ' + title);
        let actions = '';
        if (editable) actions = '<button type="button" class="button primary" data-head="start">Start this page</button>';
        else if (pageOpen(pageId, file) && gh.available() && !gh.signedIn()) actions = '<button type="button" class="button primary" data-head="sign-in">Sign in to start this page</button>';
        else if (pageOpen(pageId, file) && !gh.available()) actions = '<span class="tool-locked">Editing turns on once sign-in is set up for this course.</span>';
        setHead(crumbsFor(pageId), actions, pagerLinks(pageId));
        contentEl.innerHTML = '<h1>' + escapeHtml(title) + '</h1>' + statusBanner(sectionStatus(sectionForPage(pageId) || 'milestones'), task) + pendingBanner(file) +
          '<p>This page has not been started yet.</p>' +
          (editable ? '<p class="muted">Click Start this page. You get a box for each part of the milestone.</p>' : (pageOpen(pageId, file) ? '' : '<p class="muted">It can be started once the task opens.</p>'));
        delete contentEl.dataset.commentable;
        wireHead(pageId, file, { text: filled, sha: null });
        toolsEl.innerHTML = pagerLinks(pageId);
      });
  }

  function frozenView(pageId, file, result, ref) {
    const tag = (state.history.tags || []).find(function (t) { return t.name === ref; });
    setHead([{ label: 'Tasks and deadlines', href: '#tasks' }, { label: 'Frozen copy of ' + pageTitleFor(pageId) }], '<a class="button" href="#' + pageId + '">Open the current page</a>', '');
    contentEl.innerHTML = '<div class="banner banner-task">Frozen copy saved at the deadline' + (tag ? ', ' + escapeHtml(formatDateTime(tag.date)) : '') +
      '. This is the version used for grading.</div>' + (result ? renderMarkdown(result.text) : '<p class="muted">This page did not exist at the deadline.</p>');
    enhance(contentEl, ref);
    delete contentEl.dataset.commentable;
    toolsEl.innerHTML = '';
  }

  function homePanel() {
    const open = tasks().filter(function (t) { return t.status === 'open' || t.status === 'past_due'; });
    const upcoming = tasks().filter(function (t) { return t.status === 'upcoming'; }).slice(0, 2);
    const openThreads = state.threads.filter(function (t) { return t.state !== 'closed'; });
    const fresh = state.threads.filter(threadIsNew);
    let html = '<div class="home-panels"><div class="panel"><h4>Open tasks</h4>';
    if (!open.length) html += '<p class="muted">No task is open right now.</p>';
    open.forEach(function (t) { html += '<p><a href="#' + escapeHtml(t.file.replace(/\.md$/, '')) + '">' + escapeHtml(t.title) + '</a><br><span class="muted">Due ' + describeLocal(t.due) + '</span></p>'; });
    upcoming.forEach(function (t) { html += '<p class="muted">Next: ' + escapeHtml(t.title) + ', opens ' + describeLocal(t.opens) + '</p>'; });
    html += '</div><div class="panel"><h4>Comments</h4><p><a href="#feedback">' + openThreads.length + ' open</a>' +
      (fresh.length ? ', <strong>' + fresh.length + ' with new activity</strong>' : '') + '</p><p class="muted">You get an email when a comment mentions you.</p></div></div>';
    return html;
  }

  function insertMilestoneList() {
    const list = milestoneTasks();
    if (!list.length) return;
    let html = '<div class="milestone-list"><h2>Milestone pages</h2><div class="table-wrap"><table><thead><tr><th>Milestone</th><th>Opens</th><th>Due</th><th>Status</th><th>Page</th></tr></thead><tbody>';
    list.forEach(function (t) {
      const id = t.file.replace(/\.md$/, '');
      const started = knownFile(t.file);
      html += '<tr><td><a href="#' + id + '">' + escapeHtml(t.title) + '</a></td><td>' + describeLocal(t.opens) + '</td><td>' + describeLocal(t.due) + '</td>' +
        '<td><span class="badge badge-' + ({ upcoming: 'proposed', open: 'agreed', past_due: 'draft', closed: 'locked' }[t.status] || 'open') + '">' + escapeHtml(TASK_LABELS[t.status] || t.status) + '</span></td>' +
        '<td>' + (started ? 'Started' : '<span class="muted">Not started</span>') + '</td></tr>';
    });
    html += '</tbody></table></div></div>';
    const title = contentEl.querySelector('h1');
    let after = title;
    while (after && after.nextElementSibling && after.nextElementSibling.tagName === 'P') after = after.nextElementSibling;
    (after || contentEl.firstChild).insertAdjacentHTML('afterend', html);
  }

  function pitchBody() {
    const version = Date.now();
    return '<h1>Pitch room</h1><p>The final deck lives in this site, so the team presents from here on the classroom computer. No laptop handoff.</p>' +
      '<div class="slide-frame"><iframe src="present.html?team=' + encodeURIComponent(teamParam()) + '&amp;embedded=true&amp;v=' + version + '" title="Slide preview"></iframe></div>' +
      '<h2>While presenting</h2><ul><li>Arrow keys move between slides.</li><li>F switches to full screen. Esc leaves it.</li>' +
      '<li>S opens speaker notes in a second window. Use notes for timing cues only, since the course allows no script.</li></ul>';
  }

  // ---------- editing ----------

  function startEdit(pageId, file, text, sha, isNew) {
    const holder = document.createElement('div');
    holder.className = 'editor';
    const kind = pageId === 'pitch' ? 'deck' : pageId;
    state.editing = { pageId: pageId, file: file, sha: sha, isNew: isNew, editor: null };
    const title = isNew ? 'Starting ' + pageTitleFor(pageId) : (pageId === 'pitch' ? 'Editing the slides' : 'Editing ' + pageTitleFor(pageId));
    setHead(crumbsFor(pageId), '<span class="edit-title">' + escapeHtml(title) + '</span><span id="save-state" class="muted small"></span>' +
      '<button type="button" class="button" id="edit-cancel">Cancel</button><button type="button" class="button primary" id="edit-save">Save changes</button>', '');
    headEl.classList.add('editing');
    const task = taskForFile(file);
    contentEl.innerHTML = statusBanner(sectionStatus(sectionForPage(pageId) || 'home'), task);
    contentEl.appendChild(holder);
    delete contentEl.dataset.commentable;
    toolsEl.innerHTML = '<div class="action-bar"><button type="button" class="button" id="edit-cancel-2">Cancel</button><button type="button" class="button primary" id="edit-save-2">Save changes</button></div>';
    const options = { container: holder, markdown: text, page: kind, isWeek: /^week\d+$/.test(pageId), me: me(), onDirty: function () { document.getElementById('save-state').textContent = 'Unsaved changes'; },
      fixedRows: { due: { value: dueText(task), note: isInstructor() ? 'Change due dates in the course dashboard under Tasks.' : 'Set by your instructor.' } } };
    state.editing.editor = pageId === 'pitch' ? new window.Site.SlideEditor(options) : new window.Site.Editor(options);
    ['edit-save', 'edit-save-2'].forEach(function (id) { document.getElementById(id).addEventListener('click', saveEdit); });
    ['edit-cancel', 'edit-cancel-2'].forEach(function (id) { document.getElementById(id).addEventListener('click', cancelEdit); });
    window.scrollTo(0, 0);
  }

  function finishEdit() {
    state.editing = null;
    headEl.classList.remove('editing');
  }

  function cancelEdit() {
    if (state.editing && state.editing.editor.changed && !window.confirm('Leave without saving your changes?')) return;
    finishEdit();
    render();
  }

  function setSaving(on, label) {
    ['edit-save', 'edit-save-2', 'edit-cancel', 'edit-cancel-2'].forEach(function (id) { const b = document.getElementById(id); if (b) b.disabled = on; });
    const s = document.getElementById('save-state');
    if (s) s.textContent = label || '';
  }

  function saveEdit() {
    const ed = state.editing;
    if (!ed) return;
    const markdown = ed.editor.markdown();
    const images = ed.editor.images();
    setSaving(true, 'Saving...');
    gh.readFile(ed.file).then(function (current) {
      const changedUnderneath = ed.isNew ? !!current : (current && ed.sha && current.sha !== ed.sha);
      if (changedUnderneath) {
        setSaving(false, '');
        openModal('Someone else saved this page', '<p>A teammate saved this page while you were editing. If you save now, your version replaces theirs.</p>' +
          '<div class="modal-actions"><button type="button" class="button" id="conflict-load">Discard my changes and load theirs</button>' +
          '<button type="button" class="button primary" id="conflict-save">Save my version</button></div>');
        document.getElementById('conflict-load').addEventListener('click', function () { closeModal(); finishEdit(); render(); });
        document.getElementById('conflict-save').addEventListener('click', function () { closeModal(); ed.sha = current.sha; ed.isNew = false; commitEdit(ed, markdown, images); });
        return;
      }
      commitEdit(ed, markdown, images);
    }).catch(function (error) { setSaving(false, ''); toast(escapeHtml(error.message), 'bad'); });
  }

  function commitEdit(ed, markdown, images) {
    setSaving(true, 'Saving...');
    const message = (ed.isNew ? 'Start ' : 'Update ') + pageTitleFor(ed.pageId) + ' (' + ed.file + ')';
    const files = [{ path: ed.file, text: markdown }].concat(images);
    gh.saveFiles(files, message, 'Saved from the team site by @' + me() + '.').then(function (result) {
      if (result.status === 'conflict') {
        setSaving(false, '');
        toast('The page changed while saving. Your text is still here. Click Save changes again.', 'bad');
        return;
      }
      finishEdit();
      if (result.status === 'saved') {
        state.files[ed.file] = { exists: true, text: markdown, sha: null };
        if ((state.history.files || []).indexOf(ed.file) === -1) state.history.files.push(ed.file);
        toast('Saved.');
      } else {
        toast('This page is locked right now, so your change went to the instructor for approval.', 'warn');
      }
      return Promise.all([gh.openChanges().then(function (list) { state.pending = list; }), loadHistory()]).then(render);
    }).catch(function (error) {
      setSaving(false, '');
      toast('Not saved. ' + escapeHtml(error.message || '') + ' Your text is still here.', 'bad');
      if (!gh.signedIn()) renderAccount();
    });
  }

  // ---------- feedback, tasks, history ----------

  function renderFeedback() {
    if (sectionStatus('feedback') === 'closed') { closedView('feedback'); return; }
    document.title = 'Feedback';
    const filter = storageGet('feedback-filter') || 'open';
    const list = state.threads.filter(function (t) { return filter === 'all' || (filter === 'open' ? t.state !== 'closed' : t.state === 'closed'); });
    setHead(null, gh.available() ? '<button type="button" class="button primary" data-head="general">Start a new thread</button>' : '', '');
    const general = headEl.querySelector('[data-head="general"]');
    if (general) general.addEventListener('click', function () { commentModal('general#general', 'General', ''); });
    let html = '<h1>Feedback</h1><p>Every comment thread on this site, from the instructor and from the team. Reply here, and mark a thread resolved once the point is addressed.</p>' +
      '<div class="filter-row">' + ['open', 'resolved', 'all'].map(function (f) {
        return '<button type="button" class="filter' + (f === filter ? ' active' : '') + '" data-filter="' + f + '">' + f.charAt(0).toUpperCase() + f.slice(1) + '</button>';
      }).join('') + '</div>';
    if (!list.length) html += '<p class="muted">No threads to show.</p>';
    const groups = {};
    list.forEach(function (t) { const page = t.anchor ? t.anchor.split('#')[0] : 'general'; (groups[page] = groups[page] || []).push(t); });
    Object.keys(groups).forEach(function (page) {
      html += '<h2>' + escapeHtml(page === 'general' ? 'General' : pageTitleFor(page)) + '</h2>';
      groups[page].forEach(function (t) {
        const parts = t.anchor ? t.anchor.split('#') : [];
        const jump = parts.length === 2 && parts[0] !== 'general' ? '<a class="jump" href="#' + parts[0] + (parts[1] !== parts[0] ? '/' + parts[1] : '') + '">Go to this part of the page</a>' : '';
        html += '<div class="thread-title">' + escapeHtml(t.title.replace(/^Comment: /, '')) + ' ' + jump + '</div>' + threadHtml(t);
      });
    });
    contentEl.innerHTML = html;
    delete contentEl.dataset.commentable;
    contentEl.querySelectorAll('.filter').forEach(function (b) { b.addEventListener('click', function () { storageSet('feedback-filter', b.dataset.filter); renderFeedback(); }); });
    toolsEl.innerHTML = '';
  }

  function renderTasks() {
    document.title = 'Tasks and deadlines';
    setHead(null, '', '');
    const tags = {};
    (state.history.tags || []).forEach(function (t) { tags[t.name] = t; });
    let html = '<h1>Tasks and deadlines</h1><p>Times are ' + escapeHtml(zoneLabel()) + '. When a deadline passes, a frozen copy of the whole site is saved and used for grading. Edits made after a deadline stay visible in the change history with their time.</p>';
    if (!tasks().length) html += '<p class="muted">No tasks have been posted yet.</p>';
    else {
      html += '<div class="table-wrap"><table><thead><tr><th>Task</th><th>Section</th><th>Opens</th><th>Due</th><th>Status</th><th>Submitted</th><th>Frozen copy</th></tr></thead><tbody>';
      tasks().forEach(function (t) {
        const page = t.file ? t.file.replace(/\.md$/, '') : '';
        const tag = tags['snapshot-' + t.id];
        const badgeClass = { upcoming: 'proposed', open: 'agreed', past_due: 'draft', closed: 'locked' }[t.status] || 'open';
        html += '<tr><td>' + (page ? '<a href="#' + escapeHtml(page) + '">' + escapeHtml(t.title) + '</a>' : escapeHtml(t.title)) +
          (t.instructions ? '<div class="muted small">' + escapeHtml(t.instructions) + '</div>' : '') + '</td>' +
          '<td>' + escapeHtml(pageTitleFor(t.section)) + '</td><td>' + describeLocal(t.opens) + '</td><td>' + describeLocal(t.due) + '</td>' +
          '<td><span class="badge badge-' + badgeClass + '">' + escapeHtml(TASK_LABELS[t.status] || t.status) + '</span>' +
          (t.status === 'past_due' && t.late_until ? '<div class="muted small">until ' + describeLocal(t.late_until) + '</div>' : '') + '</td>' +
          '<td>' + submittedCell(t) + '</td>' +
          '<td>' + (tag && page ? '<a href="#' + escapeHtml(page) + '@' + encodeURIComponent(tag.name) + '">View</a>' : '<span class="muted">Not yet</span>') + '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    contentEl.innerHTML = html;
    delete contentEl.dataset.commentable;
    toolsEl.innerHTML = '';
  }

  function submittedCell(task) {
    const sub = submission(task);
    if (!sub || !sub.past) return '<span class="muted">Before the deadline</span>';
    if (sub.after.length) return '<span class="badge badge-late">Late</span><div class="muted small">' + escapeHtml(formatDateTime(sub.after[0].date)) + '</div>';
    if (sub.before.length) return '<span class="badge badge-agreed">On time</span>';
    return '<span class="muted">Nothing saved</span>';
  }

  function isSync(commit) { return /\(sync\)$/.test(commit.message || ''); }
  function friendlyMessage(c) { return String(c.message || '').replace(/ \((?:form )?#\d+\)/g, '').replace(/ \([a-z0-9-]+\.md\)$/, ''); }

  function renderActivity(pageFilter) {
    const file = pageFilter ? (pageFilter === 'pitch' ? 'deck.md' : pageFilter + '.md') : '';
    document.title = pageFilter ? pageTitleFor(pageFilter) + ' history' : 'Change history';
    const showSync = storageGet('show-sync') === '1';
    const all = (state.history.commits || []).filter(function (c) { return !file || (c.files || []).indexOf(file) !== -1; });
    const commits = all.filter(function (c) { return showSync || !isSync(c); });
    const hidden = all.length - commits.length;
    setHead(pageFilter ? crumbsFor(pageFilter).map(function (c, i, list) { return i === list.length - 1 ? { label: c.label, href: '#' + pageFilter } : c; }).concat([{ label: 'History' }]) : null, '', '');
    let html = '<h1>' + (pageFilter ? 'History of ' + escapeHtml(pageTitleFor(pageFilter)) : 'Change history') + '</h1>' +
      '<p>Every saved change, with who made it and when. Click a change to see exactly what was added or removed. Nothing here can be erased.</p>' +
      '<label class="muted small"><input type="checkbox" id="show-sync"' + (showSync ? ' checked' : '') + '> Show changes made by the course sync (locks, tasks, site updates)' + (hidden ? ', ' + hidden + ' hidden' : '') + '</label>';
    if (!commits.length) html += '<p class="muted">No changes recorded yet.</p>';
    else {
      html += '<div class="table-wrap"><table><thead><tr><th>When (Eastern)</th><th>Who</th><th>What changed</th>' + (file ? '' : '<th>Pages</th>') + '</tr></thead><tbody>';
      commits.forEach(function (c) {
        const pages = (c.files || []).filter(function (f) { return /\.md$/.test(f); }).map(function (f) {
          const id = f === 'deck.md' ? 'pitch' : f.replace(/\.md$/, '');
          return '<a href="#' + escapeHtml(id) + '">' + escapeHtml(pageTitleFor(id)) + '</a>';
        }).join(', ');
        html += '<tr><td class="nowrap">' + escapeHtml(formatDateTime(c.date)) + '</td><td>' + escapeHtml(isSync(c) ? 'Course sync' : displayName(c.login || c.name)) + '</td>' +
          '<td><a href="#change/' + escapeHtml(c.sha) + '">' + escapeHtml(friendlyMessage(c)) + '</a>' + (isLateCommit(c) ? ' <span class="badge badge-late">Late</span>' : '') + '</td>' + (file ? '' : '<td>' + pages + '</td>') + '</tr>';
      });
      html += '</tbody></table></div>';
    }
    contentEl.innerHTML = html;
    delete contentEl.dataset.commentable;
    document.getElementById('show-sync').addEventListener('change', function (e) { storageSet('show-sync', e.target.checked ? '1' : '0'); renderActivity(pageFilter); });
    toolsEl.innerHTML = '';
  }

  function diffLine(line) {
    const sign = line.charAt(0);
    const text = line.slice(1);
    let body;
    if (/^\s*\|.*\|\s*$/.test(text) && !/^\s*\|[\s:|-]+\|\s*$/.test(text)) {
      body = text.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(function (cell) { return '<span class="diff-cell">' + escapeHtml(cell.trim().replace(/\\\|/g, '|').replace(/<br>/g, ' / ')) + '</span>'; }).join('');
    } else if (/^\s*\|[\s:|-]+\|\s*$/.test(text)) return '';
    else body = escapeHtml(text);
    return '<div class="diff-line diff-' + (sign === '+' ? 'add' : 'del') + '"><span class="diff-sign">' + (sign === '+' ? 'Added' : 'Removed') + '</span><span class="diff-text">' + body + '</span></div>';
  }

  function renderChange(sha) {
    document.title = 'Change';
    setHead([{ label: 'Change history', href: '#activity' }, { label: 'One change' }], '', '');
    contentEl.innerHTML = '<p class="muted">Loading the change...</p>';
    toolsEl.innerHTML = '';
    delete contentEl.dataset.commentable;
    gh.commit(sha).then(function (c) {
      const who = c.author ? c.author.login : c.commit.author.name;
      let html = '<h1>' + escapeHtml(friendlyMessage({ message: c.commit.message.split('\n')[0] })) + '</h1>' +
        '<p class="muted">' + escapeHtml(/\(sync\)$/.test(c.commit.message.split('\n')[0]) ? 'Course sync' : displayName(who)) + ', ' + escapeHtml(formatDateTime(c.commit.author.date)) + '</p>';
      (c.files || []).forEach(function (f) {
        if (/\.md$/.test(f.filename)) {
          const id = f.filename === 'deck.md' ? 'pitch' : f.filename.replace(/\.md$/, '');
          const lines = String(f.patch || '').split('\n').filter(function (l) { return /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l); });
          html += '<div class="diff-file"><h2><a href="#' + escapeHtml(id) + '">' + escapeHtml(pageTitleFor(id)) + '</a></h2>' +
            (lines.length ? lines.map(diffLine).join('') : '<p class="muted">No text changed.</p>');
          if (canWrite() && pageOpen(id, f.filename)) {
            html += '<div class="action-bar">' + (f.status !== 'added' ? '<button type="button" class="button" data-restore="before" data-file="' + escapeHtml(f.filename) + '">Undo this change on this page</button>' : '') +
              '<button type="button" class="button" data-restore="after" data-file="' + escapeHtml(f.filename) + '">Restore the page to this version</button></div>';
          }
          html += '</div>';
        } else if (/\.(png|jpe?g|gif|webp)$/i.test(f.filename)) {
          html += '<div class="diff-file"><h2>Image ' + escapeHtml(f.status) + '</h2>' + (f.status !== 'removed' ? '<img class="diff-image" data-repo-src="' + escapeHtml(f.filename) + '" alt="">' : '') + '</div>';
        } else {
          html += '<div class="diff-file"><p class="muted">Site file updated: ' + escapeHtml(f.filename) + '</p></div>';
        }
      });
      contentEl.innerHTML = html;
      resolveImages(contentEl, c.sha);
      contentEl.querySelectorAll('[data-restore]').forEach(function (b) {
        b.addEventListener('click', function () {
          const ref = b.dataset.restore === 'before' ? c.parents[0].sha : c.sha;
          const file = b.dataset.file;
          const id = file === 'deck.md' ? 'pitch' : file.replace(/\.md$/, '');
          confirmModal(b.textContent, 'This saves a new version of ' + pageTitleFor(id) + '. The current version stays in the history.', 'Restore', function () {
            b.disabled = true; b.textContent = 'Restoring...';
            gh.readFile(file, ref).then(function (old) {
              return gh.saveFiles([{ path: file, text: old ? old.text : '' }], 'Restore ' + pageTitleFor(id) + ' (' + file + ')', 'Restored from the team site by @' + me() + '.');
            }).then(function (result) {
              toast(result.status === 'saved' ? 'Restored.' : 'This page is locked, so the restore went to the instructor for approval.', result.status === 'saved' ? '' : 'warn');
              return loadHistory().then(function () { window.location.hash = '#' + id; });
            }).catch(function (error) { toast(escapeHtml(error.message), 'bad'); b.disabled = false; });
          });
        });
      });
    }).catch(function () {
      contentEl.innerHTML = '<p class="muted">This change could not be loaded right now. Sign in, or try again in a few minutes.</p>';
    });
  }

  // ---------- router ----------

  function parseHash() {
    const raw = decodeURIComponent(window.location.hash.replace(/^#\/?/, ''));
    if (raw.indexOf('change/') === 0) return { page: 'change', arg: raw.slice(7) };
    if (raw.indexOf('history/') === 0) return { page: 'history', arg: raw.slice(8) };
    const at = raw.split('@');
    const parts = at[0].split('/');
    const page = /^[a-z0-9-]+$/.test(parts[0]) ? parts[0] : 'home';
    return { page: page, scrollTo: parts[1] || '', ref: at[1] || '' };
  }

  function render(keepScroll) {
    const route = parseHash();
    state.pageId = route.page;
    selectionButton.hidden = true;
    headEl.classList.remove('editing');
    markActive(route.page === 'history' ? route.arg : route.page);
    const y = window.scrollY;
    if (!keepScroll) window.scrollTo(0, 0);
    let work;
    if (route.page === 'feedback') work = renderFeedback();
    else if (route.page === 'tasks') work = renderTasks();
    else if (route.page === 'activity') work = renderActivity('');
    else if (route.page === 'history') work = renderActivity(route.arg);
    else if (route.page === 'change') work = renderChange(route.arg);
    else work = renderFilePage(route.page, route.scrollTo, route.ref);
    if (keepScroll) Promise.resolve(work).then(function () { window.scrollTo(0, y); });
    buildNavCount();
    return work;
  }

  function rerender() { return render(true); }

  function buildNavCount() {
    const count = navEl.querySelector('a[data-page="feedback"] .nav-count');
    const open = state.threads.filter(function (t) { return t.state !== 'closed'; }).length;
    if (count) { count.textContent = open; count.hidden = !open; }
  }

  function onHashChange() {
    if (state.skipHash) { state.skipHash = false; return; }
    if (state.editing && state.editing.editor.changed) {
      if (!window.confirm('Leave without saving your changes?')) {
        state.skipHash = true;
        history.back();
        return;
      }
    }
    finishEdit();
    render();
  }

  // ---------- course page: sign in and find your team ----------

  const PAGE_FILES = ['home.md', 'decisions.md', 'brief.md', 'milestones.md', 'evidence.md', 'ai-log.md', 'meetings.md', 'deck.md'];
  function loadHistory() {
    const files = PAGE_FILES.slice();
    tasks().forEach(function (t) { if (t.file && files.indexOf(t.file) === -1) files.push(t.file); });
    return gh.changes(files).then(function (h) { state.history = h; }).catch(function () { /* keep what is shown */ });
  }

  const landingEl = document.getElementById('landing');
  const layoutEl = document.querySelector('.layout');
  function showLanding(html) {
    layoutEl.hidden = true;
    landingEl.hidden = false;
    landingEl.innerHTML = '<div class="landing-card"><div class="landing-course">' + escapeHtml((state.site && state.site.course_title) || 'Course') + '</div>' + html + '</div>';
    document.title = ((state.site && state.site.course_title) || 'Course') + ' team sites';
    landingEl.querySelectorAll('[data-sign-in]').forEach(function (b) { b.addEventListener('click', function () { gh.signIn(window.location.hash || '#home'); }); });
    landingEl.querySelectorAll('[data-sign-out]').forEach(function (b) { b.addEventListener('click', function () { gh.signOut(); window.location.href = courseHome(); }); });
  }
  function instructorName() { return (state.site && state.site.instructor_display) || 'your instructor'; }
  function signedInLine() {
    const u = gh.user();
    return '<p class="landing-who">Signed in as <strong>' + escapeHtml(u ? u.login : '') + '</strong>. <button type="button" class="linkish" data-sign-out>Not you? Sign out</button></p>';
  }
  function signInBlock(lead) {
    return '<h1>' + lead + '</h1>' +
      '<p>Sign in with your GitHub account. You will see your own team\'s site and no one else\'s.</p>' +
      '<button type="button" class="button primary landing-button" data-sign-in>Sign in with GitHub</button>' +
      '<div class="landing-help"><h2>First time here?</h2><ol>' +
      '<li>Find the email from GitHub inviting you to join <strong>' + escapeHtml((state.site && state.site.org) || '') + '</strong>, sent to your school address, and accept it. No GitHub account yet? You can create a free one from that email.</li>' +
      '<li>Come back to this page and click Sign in with GitHub. Approve the course app the first time it asks.</li>' +
      '<li>Your team\'s site opens. Bookmark this page, not the team page, and sign in here each time.</li></ol></div>';
  }

  function describeTeam(repo) {
    const m = String(repo.description || '').match(/^(.*) team site, (.*), (.*)$/);
    return { repo: repo.name, name: m ? m[1] : repo.name, campus: m ? m[2] : '', semester: m ? m[3] : '', archived: !!repo.archived };
  }
  function semesterRank(text) {
    const m = String(text || '').match(/(\d{4})\s*(Spring|Summer|Fall|Winter)?/i);
    if (!m) return 0;
    return Number(m[1]) * 10 + ({ winter: 1, spring: 2, summer: 3, fall: 4 }[String(m[2] || '').toLowerCase()] || 0);
  }
  function isTeamRepo(repo) {
    const site = state.site || {};
    const system = [site.template_repo, site.admin_repo, site.records_repo, site.site_repo].filter(Boolean).map(function (n) { return n.toLowerCase(); });
    return system.indexOf(String(repo.name).toLowerCase()) === -1 && / team site, /.test(repo.description || '');
  }
  function teamLink(t) { return courseHome() + '?team=' + encodeURIComponent(t.repo) + '#home'; }

  function landing(signin) {
    if (!gh.available()) { showLanding('<h1>Team sites</h1><p>Sign-in is not set up for this course yet.</p>'); return; }
    if (!gh.signedIn()) {
      showLanding(signInBlock('Your agency project team site') + (signin && signin.error ? '<p class="landing-error">' + escapeHtml(signin.error) + '</p>' : ''));
      return;
    }
    showLanding('<h1>Finding your team</h1><p class="muted">One moment.</p>');
    const login = (gh.user() || {}).login || '';
    const teacher = !!(state.site && state.site.instructor && login.toLowerCase() === String(state.site.instructor).toLowerCase());
    gh.myRepos((state.site && state.site.org) || '').then(function (repos) {
      const teams = repos.filter(isTeamRepo).map(describeTeam).sort(function (a, b) {
        return semesterRank(b.semester) - semesterRank(a.semester) || a.campus.localeCompare(b.campus) || a.name.localeCompare(b.name);
      });
      const listAll = /(^|[?&])all(=|&|$)/.test(window.location.search.slice(1));
      if (!teacher && !listAll) {
        const current = teams.filter(function (t) { return !t.archived; });
        if (current.length === 1) { window.location.replace(teamLink(current[0])); return; }
      }
      if (!teams.length) {
        const invite = 'https://github.com/orgs/' + encodeURIComponent((state.site && state.site.org) || '') + '/invitation';
        showLanding('<h1>You are not on a team yet</h1>' + signedInLine() +
          '<p>If GitHub emailed you an invitation, accept it first, then reload this page.</p>' +
          '<p><a class="button primary landing-button" href="' + invite + '" target="_blank" rel="noopener">Open my invitation on GitHub</a></p>' +
          '<p class="muted">No invitation? Ask ' + escapeHtml(instructorName()) + ' to check the email address on the class roster. If you signed in with a different GitHub account than the one you used for the invitation, sign out and sign in with that one.</p>');
        return;
      }
      let html = '<h1>' + (teacher ? 'All team sites' : 'Your team sites') + '</h1>' + signedInLine();
      if (teacher && state.site.admin_repo) html += '<p><a href="' + escapeHtml(courseHome() + state.site.admin_repo + '/') + '">Open the course dashboard</a></p>';
      let group = '';
      teams.forEach(function (t) {
        const label = [t.semester, t.campus].filter(Boolean).join(', ');
        if (label !== group) { if (group) html += '</div>'; html += '<h2 class="landing-group">' + escapeHtml(label || 'Other') + '</h2><div class="landing-list">'; group = label; }
        html += '<a class="landing-team" href="' + escapeHtml(teamLink(t)) + '"><strong>' + escapeHtml(t.name) + '</strong>' + (t.archived ? '<span class="muted small">Archived, read only</span>' : '') + '</a>';
      });
      if (group) html += '</div>';
      showLanding(html);
    }).catch(function (error) {
      showLanding('<h1>Your team could not be loaded</h1>' + signedInLine() + '<p>' + escapeHtml(error.message || '') + ' Reload the page to try again.</p>');
    });
  }

  // A team page opened without access: not signed in, or not on that team.
  function gate(kind, signin) {
    if (kind === 'signin') {
      showLanding(signInBlock('Sign in to open this team site') + (signin && signin.error ? '<p class="landing-error">' + escapeHtml(signin.error) + '</p>' : ''));
      return;
    }
    const home = '<p><a class="button primary landing-button" href="' + escapeHtml(courseHome()) + '">Go to my team</a></p>';
    if (kind === 'noaccess') {
      showLanding('<h1>This team site is not yours</h1>' + signedInLine() + '<p>Each team site opens only for its own members and ' + escapeHtml(instructorName()) + '.</p>' + home);
    } else {
      showLanding('<h1>This team site is not ready yet</h1>' + signedInLine() + '<p>Try again in a few minutes.</p>' + home);
    }
  }

  function start() {
    fetchJson('site.json', {}).then(function (site) {
      state.site = site || {};
      applyColor();
      gh.configure({ owner: state.site.org || '', repo: teamParam(), authUrl: state.site.auth_url || '' });
      return gh.handleReturn();
    }).then(function (signin) {
      if (!teamParam()) return landing(signin);
      if (!gh.available() || !gh.signedIn()) return gate('signin', signin);
      return gh.repoDetails().then(function (details) {
        if (!details.exists) return gate('noaccess', signin);
        return gh.readFile('course.json').then(function (file) {
          let course = null;
          try { course = file ? JSON.parse(file.text) : null; } catch (e) { course = null; }
          if (!course) return gate('notready', signin);
          state.course = course;
          state.perms = details.permissions;
          applyColor();
          const seenKey = 'last-seen:' + teamParam();
          state.lastSeen = Number(storageGet(seenKey) || 0);
          return Promise.all([loadHistory(), gh.openChanges()]).then(function (results) {
            state.pending = results[1] || [];
            return reloadThreads();
          }).then(function () {
            state.studentView = isInstructorAccount() && storageGet('student-view') === '1';
            document.addEventListener('click', function (e) { if (e.target.closest('[data-view-switch]')) switchView(); });
            layoutEl.hidden = false;
            landingEl.hidden = true;
            buildNav();
            renderAccount();
            renderViewStrip();
            setupSelectionComments();
            contentEl.addEventListener('click', onCommentClick);
            modalBack.addEventListener('click', onCommentClick);
            window.addEventListener('hashchange', onHashChange);
            window.addEventListener('beforeunload', function (e) { if (state.editing && state.editing.editor.changed) { e.preventDefault(); e.returnValue = ''; } });
            render();
            storageSet(seenKey, String(Date.now()));
            if (signin && signin.error) toast(escapeHtml(signin.error), 'bad');
            else if (signin && signin.signedIn) toast(canWrite() ? 'Signed in. You can now edit pages and comment.' : 'Signed in. This team site is read only for you.', canWrite() ? '' : 'warn');
          });
        });
      });
    }).catch(function (error) {
      showLanding('<h1>The site could not load</h1><p>' + escapeHtml((error && error.message) || '') + ' Reload the page to try again.</p>');
    });
  }

  start();
})();
