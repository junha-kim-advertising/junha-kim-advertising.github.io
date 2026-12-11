// Sign-in, reading and saving for the course site.
//
// Students sign in once with the course's GitHub App. The site then reads and saves their team's pages,
// posts comments, and shows history through the GitHub API in their name, so they never need to open GitHub.
// Team repositories can be private: everything is read with the student's own sign-in, so a student
// only ever sees the teams GitHub lets them see.
// Saving always goes through a pull request: open pages are saved at once, and locked pages wait for
// the instructor. The lock rule lives on GitHub, so this file cannot get around it.
window.Site = window.Site || {};
(function (Site) {
  'use strict';

  const API = 'https://api.github.com';
  const KEY = 'site-auth';
  const NONCE_KEY = 'site-auth-nonce';
  const AFTER_KEY = 'site-auth-after';
  const cfg = { owner: '', repo: '', authUrl: '' };
  let auth = null;

  function storage(kind) { try { return window[kind]; } catch (e) { return null; } }
  function load(kind, key) { const s = storage(kind); try { return s ? s.getItem(key) : null; } catch (e) { return null; } }
  function save(kind, key, value) { const s = storage(kind); try { if (s) { if (value == null) s.removeItem(key); else s.setItem(key, value); } } catch (e) { /* blocked */ } }
  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function encode64(text) { return btoa(unescape(encodeURIComponent(text))); }
  function decode64(text) { return decodeURIComponent(escape(atob(String(text).replace(/\s/g, '')))); }
  function repoPath(rest) { return '/repos/' + cfg.owner + '/' + cfg.repo + (rest || ''); }

  function ApiError(status, message, data) { this.status = status; this.message = message; this.data = data; }
  ApiError.prototype = Object.create(Error.prototype);

  // ---------- sign in ----------

  function configure(options) {
    cfg.owner = options.owner; cfg.repo = options.repo || ''; cfg.authUrl = (options.authUrl || '').replace(/\/$/, '');
    try { auth = JSON.parse(load('localStorage', KEY) || 'null'); } catch (e) { auth = null; }
  }

  function available() { return !!cfg.authUrl; }
  function signedIn() { return !!(auth && auth.token); }
  function user() { return auth ? { login: auth.login, name: auth.name, avatar: auth.avatar } : null; }

  function signIn(afterHash) {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(18))).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    save('sessionStorage', NONCE_KEY, nonce);
    save('sessionStorage', AFTER_KEY, afterHash || window.location.hash || '#home');
    const back = window.location.origin + window.location.pathname + window.location.search;
    window.location.href = cfg.authUrl + '/login?return=' + encodeURIComponent(back) + '&nonce=' + nonce;
  }

  function signOut() {
    auth = null;
    save('localStorage', KEY, null);
  }

  // Called once at start. Finishes a sign-in if the address carries one. Returns the page to show next.
  function handleReturn() {
    const hash = window.location.hash || '';
    if (hash.indexOf('#signin-error') === 0) {
      const code = decodeURIComponent(hash.split('=')[1] || '').replace(/[^a-z_]/gi, '');
      window.history.replaceState(null, '', window.location.pathname + window.location.search + (load('sessionStorage', AFTER_KEY) || '#home'));
      const why = { access_denied: 'Sign-in was cancelled.', cancelled: 'Sign-in was cancelled.', incorrect_client_credentials: 'The course sign-in is not set up correctly. Tell your instructor.' }[code];
      return Promise.resolve({ error: (why || 'Sign-in did not finish.') + (code && !why ? ' GitHub said: ' + code + '.' : '') + ' Try again.' });
    }
    if (hash.indexOf('#signin=') !== 0) return Promise.resolve({});
    let payload = null;
    try { payload = JSON.parse(atob(decodeURIComponent(hash.slice(8)))); } catch (e) { payload = null; }
    const after = load('sessionStorage', AFTER_KEY) || '#home';
    window.history.replaceState(null, '', window.location.pathname + window.location.search + after);
    if (!payload || !payload.token || payload.nonce !== load('sessionStorage', NONCE_KEY)) {
      return Promise.resolve({ error: 'Sign-in could not be confirmed. Try again.' });
    }
    save('sessionStorage', NONCE_KEY, null);
    auth = { token: payload.token, refresh: payload.refresh, expires: payload.expires };
    return request('GET', '/user').then(function (me) {
      auth.login = me.login; auth.name = me.name || me.login; auth.avatar = me.avatar_url;
      save('localStorage', KEY, JSON.stringify(auth));
      return { signedIn: true };
    }).catch(function () {
      signOut();
      return { error: 'Sign-in could not be confirmed. Try again.' };
    });
  }

  function refreshIfNeeded(force) {
    if (!auth || !auth.refresh) return Promise.resolve();
    if (!force && auth.expires && auth.expires - Date.now() > 5 * 60 * 1000) return Promise.resolve();
    return fetch(cfg.authUrl + '/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh: auth.refresh }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (fresh) {
        if (!fresh || !fresh.token) { signOut(); throw new ApiError(401, 'Your sign-in expired. Sign in again.'); }
        auth.token = fresh.token; auth.refresh = fresh.refresh || auth.refresh; auth.expires = fresh.expires;
        save('localStorage', KEY, JSON.stringify(auth));
      });
  }

  // ---------- API ----------

  function request(method, path, body, options) {
    options = options || {};
    const run = function () {
      const headers = { Accept: options.accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      if (auth && auth.token && !options.anonymous) headers.Authorization = 'Bearer ' + auth.token;
      if (body) headers['Content-Type'] = 'application/json';
      return fetch(path.indexOf('http') === 0 ? path : API + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    };
    const start = auth && auth.token && !options.anonymous ? refreshIfNeeded(false) : Promise.resolve();
    return start.then(run).then(function (r) {
      if (r.status === 401 && auth && auth.refresh && !options.retried) {
        return refreshIfNeeded(true).then(function () { return request(method, path, body, Object.assign({}, options, { retried: true })); });
      }
      return r.text().then(function (text) {
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (r.status === 401) { signOut(); throw new ApiError(401, 'Your sign-in expired. Sign in again.', data); }
        if (!r.ok) throw new ApiError(r.status, (data && data.message) || ('GitHub answered ' + r.status), data);
        return data;
      });
    });
  }

  // Whether the signed-in person can open this team's repository, and what they may do there.
  function repoDetails() {
    return request('GET', repoPath('')).then(function (repo) {
      return { exists: true, permissions: repo.permissions || { push: false, admin: false }, private: !!repo.private, archived: !!repo.archived };
    }).catch(function (error) { if (error.status === 404 || error.status === 403) return { exists: false }; throw error; });
  }

  // The course's team repositories this person can open. Students see only their own team.
  function myRepos(org) {
    return request('GET', '/user/installations?per_page=100').then(function (data) {
      const inst = ((data && data.installations) || []).find(function (i) { return i.account && String(i.account.login).toLowerCase() === String(org).toLowerCase(); });
      if (!inst) return [];
      const out = [];
      function page(n) {
        return request('GET', '/user/installations/' + inst.id + '/repositories?per_page=100&page=' + n).then(function (d) {
          const list = (d && d.repositories) || [];
          out.push.apply(out, list);
          if (list.length === 100 && n < 10) return page(n + 1);
          return out;
        });
      }
      return page(1);
    });
  }

  // A picture or file from the repository, as a blob. Works for private repositories.
  function readBlob(path, ref) {
    if (!auth || !auth.token) return Promise.reject(new ApiError(401, 'Sign in to see this.'));
    const url = API + repoPath('/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(ref || 'main'));
    return refreshIfNeeded(false).then(function () {
      return fetch(url, { headers: { Accept: 'application/vnd.github.raw', Authorization: 'Bearer ' + auth.token, 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store' });
    }).then(function (r) { if (!r.ok) throw new ApiError(r.status, 'Could not load ' + path); return r.blob(); });
  }

  function graphql(query, variables) {
    return request('POST', '/graphql', { query: query, variables: variables || {} }).then(function (data) {
      if (data && data.errors && data.errors.length) throw new ApiError(400, data.errors[0].message, data);
      return (data && data.data) || {};
    });
  }

  // Every saved change with who made it and which pages it touched, the frozen copies, and the file list,
  // in one request. files: the pages to follow, for example ['home.md', 'week09.md'].
  function changes(files) {
    const fields = 'oid messageHeadline authoredDate author { name user { login } }';
    const parts = files.map(function (f, i) { return 'f' + i + ': history(first: 100, path: ' + JSON.stringify(f) + ') { nodes { ' + fields + ' } }'; });
    const query = 'query($o: String!, $r: String!) { repository(owner: $o, name: $r) { ' +
      'ref(qualifiedName: "refs/heads/main") { target { ... on Commit { all: history(first: 100) { nodes { ' + fields + ' } } ' + parts.join(' ') + ' } } } ' +
      'refs(refPrefix: "refs/tags/", first: 100) { nodes { name target { oid ... on Commit { committedDate } ... on Tag { target { oid ... on Commit { committedDate } } } } } } ' +
      'object(expression: "main:") { ... on Tree { entries { name type object { ... on Tree { entries { name type } } } } } } } }';
    return graphql(query, { o: cfg.owner, r: cfg.repo }).then(function (data) {
      const repo = data.repository || {};
      const target = (repo.ref && repo.ref.target) || {};
      const byOid = {};
      const order = [];
      function add(node, file) {
        let c = byOid[node.oid];
        if (!c) {
          c = byOid[node.oid] = { sha: node.oid, name: (node.author && node.author.name) || '', login: (node.author && node.author.user && node.author.user.login) || '',
            date: node.authoredDate, message: node.messageHeadline, files: [] };
          order.push(c);
        }
        if (file && c.files.indexOf(file) === -1) c.files.push(file);
      }
      ((target.all && target.all.nodes) || []).forEach(function (n) { add(n, null); });
      files.forEach(function (f, i) { ((target['f' + i] && target['f' + i].nodes) || []).forEach(function (n) { add(n, f); }); });
      order.sort(function (a, b) { return Date.parse(b.date) - Date.parse(a.date); });
      const tags = ((repo.refs && repo.refs.nodes) || []).filter(function (t) { return t.name.indexOf('snapshot-') === 0; }).map(function (t) {
        const commit = t.target && t.target.target ? t.target.target : t.target;
        return { name: t.name, sha: commit && commit.oid, date: commit && commit.committedDate };
      });
      const list = [];
      ((repo.object && repo.object.entries) || []).forEach(function (e) {
        if (e.type === 'blob') list.push(e.name);
        else if (e.type === 'tree' && e.object && e.object.entries) e.object.entries.forEach(function (x) { if (x.type === 'blob') list.push(e.name + '/' + x.name); });
      });
      return { commits: order, tags: tags, files: list };
    });
  }

  function permissions() {
    if (!signedIn()) return Promise.resolve({ push: false, admin: false });
    return request('GET', repoPath('')).then(function (repo) { return repo.permissions || { push: false, admin: false }; })
      .catch(function () { return { push: false, admin: false }; });
  }

  function readFile(path, ref) {
    return request('GET', repoPath('/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(ref || 'main')))
      .then(function (data) { return { text: decode64(data.content || ''), sha: data.sha }; })
      .catch(function (error) { if (error.status === 404) return null; throw error; });
  }

  // Saves one or more files in a single change, in the signed-in person's name.
  // files: [{ path, text } or { path, base64 }]
  // Returns { status: 'saved' } when the change is in, { status: 'waiting', number } when a lock holds it
  // for the instructor, or { status: 'conflict' } when the page changed underneath.
  function saveFiles(files, message, note) {
    const branch = 'site/' + (auth.login || 'user').toLowerCase().replace(/[^a-z0-9-]/g, '') + '-' + Date.now();
    let pr = null;
    return request('GET', repoPath('/git/ref/heads/main')).then(function (ref) {
      const base = ref.object.sha;
      return request('GET', repoPath('/git/commits/' + base)).then(function (commit) {
        return Promise.all(files.map(function (file) {
          if (file.base64) {
            return request('POST', repoPath('/git/blobs'), { content: file.base64, encoding: 'base64' })
              .then(function (blob) { return { path: file.path, mode: '100644', type: 'blob', sha: blob.sha }; });
          }
          return Promise.resolve({ path: file.path, mode: '100644', type: 'blob', content: file.text });
        })).then(function (tree) {
          return request('POST', repoPath('/git/trees'), { base_tree: commit.tree.sha, tree: tree });
        }).then(function (tree) {
          return request('POST', repoPath('/git/commits'), { message: message, tree: tree.sha, parents: [base] });
        });
      });
    }).then(function (commit) {
      return request('POST', repoPath('/git/refs'), { ref: 'refs/heads/' + branch, sha: commit.sha });
    }).then(function () {
      return request('POST', repoPath('/pulls'), { title: message, head: branch, base: 'main', body: note || 'Saved from the team site.' });
    }).then(function (created) {
      pr = created;
      return tryMerge(pr.number, branch, 0);
    });
  }

  function tryMerge(number, branch, attempt) {
    return wait(attempt === 0 ? 1200 : 2500).then(function () {
      return request('PUT', repoPath('/pulls/' + number + '/merge'), { merge_method: 'squash' });
    }).then(function () {
      return request('DELETE', repoPath('/git/refs/heads/' + branch)).catch(function () { return null; })
        .then(function () { return { status: 'saved', number: number }; });
    }).catch(function (error) {
      if (error.status !== 405 && error.status !== 409 && error.status !== 422) throw error;
      return request('GET', repoPath('/pulls/' + number)).then(function (pull) {
        if (pull.merged) return { status: 'saved', number: number };
        if (pull.mergeable_state === 'dirty') {
          return request('PATCH', repoPath('/pulls/' + number), { state: 'closed' })
            .then(function () { return request('DELETE', repoPath('/git/refs/heads/' + branch)); })
            .catch(function () { return null; })
            .then(function () { return { status: 'conflict' }; });
        }
        if (pull.mergeable_state === 'blocked' && attempt >= 1) return { status: 'waiting', number: number };
        if (attempt >= 5) return { status: 'waiting', number: number };
        return tryMerge(number, branch, attempt + 1);
      });
    });
  }

  function openChanges() {
    return request('GET', repoPath('/pulls?state=open&per_page=50')).catch(function () { return []; });
  }

  function commit(sha) { return request('GET', repoPath('/commits/' + sha)); }

  // ---------- comments ----------

  function listAll(path) {
    const out = [];
    function page(n) {
      return request('GET', repoPath(path + (path.indexOf('?') === -1 ? '?' : '&') + 'per_page=100&page=' + n)).then(function (items) {
        out.push.apply(out, items || []);
        if (items && items.length === 100 && n < 5) return page(n + 1);
        return out;
      });
    }
    return page(1);
  }

  function issues() { return listAll('/issues?state=all'); }
  function issueComments() { return listAll('/issues/comments'); }
  function createIssue(title, body) { return request('POST', repoPath('/issues'), { title: title, body: body }); }
  function updateIssue(number, fields) { return request('PATCH', repoPath('/issues/' + number), fields); }
  function addComment(number, body) { return request('POST', repoPath('/issues/' + number + '/comments'), { body: body }); }
  function editComment(id, body) { return request('PATCH', repoPath('/issues/comments/' + id), { body: body }); }
  function deleteComment(id) { return request('DELETE', repoPath('/issues/comments/' + id)); }

  Site.gh = {
    configure: configure, available: available, signedIn: signedIn, user: user, signIn: signIn, signOut: signOut,
    handleReturn: handleReturn, request: request, permissions: permissions, readFile: readFile, saveFiles: saveFiles,
    repoDetails: repoDetails, myRepos: myRepos, readBlob: readBlob, graphql: graphql, changes: changes,
    openChanges: openChanges, commit: commit, issues: issues, issueComments: issueComments, createIssue: createIssue,
    updateIssue: updateIssue, addComment: addComment, editComment: editComment, deleteComment: deleteComment,
    encode64: encode64, decode64: decode64, ApiError: ApiError
  };
})(window.Site);
