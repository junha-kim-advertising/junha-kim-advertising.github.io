// The page editor. Students fill in text boxes, table rows, lists, and images. They never see Markdown.
// The page is read into blocks (headings, text, tables, lists, images), shown as form fields, and
// written back to the same Markdown the site displays. Headings and course instructions stay fixed.
window.Site = window.Site || {};
(function (Site) {
  'use strict';

  // Course instructions that appear in the page templates. They are shown as guidance and never edited.
  const GUIDANCE = [
    'Read this page at the start of every team meeting. The milestone lead updates it before the session ends.',
    'Write each decision in one sentence. Change the status only after the team agrees in a meeting.',
    'One row per decision, newest first. Add a row the same day the team decides something. This log becomes the decision trail in the process portfolio, so the cause column matters most. Write what changed your mind, not "we realized."',
    'Write people as @username. The site shows each person\'s chosen name.',
    'Every factual claim in your work must rest on something a team member examined personally. Add the source here the day you examine it, then cite its ID in the deliverable.',
    'One cumulative table for the whole term. One row per artifact per tool. Add a row the same week the artifact is produced, including artifacts where no AI was used.',
    'A row with an empty rejection column, where a tool was used, reads as a row where nothing was judged.',
    'Newest meeting first. Record decisions and tasks, not a transcript. Any decision listed here also goes in the [decision log](decisions.md).',
    'The brief is the contract for the rest of the semester. Everything after it is judged against it.',
    'Each task has its own page. Open tasks are listed on the Home page and under Tasks and deadlines. The lead for each week starts the page, fills it in, and updates the Home page before the session ends.',
    'List each one and add it to the [decision log](decisions.md).'
  ];
  // Template prompts. They become the light grey hint inside an empty text box.
  const PROMPTS = [
    'Write the deliverable here, or link the file if it is an image or a document.',
    'Did anything change your thinking this week? If so, what caused it?',
    'Three to five sentences on what the brand is, where it sits in its category, and what has changed recently.',
    'One sentence naming the single obstacle the communication has to solve.',
    'What the communication must achieve, with a number and a timeframe.',
    'Defined by behavior, belief, and situation, with at least one piece of evidence.',
    'One idea in one clause.'
  ];
  const CHOICES = {
    mode: ['Not used', 'Author then critique', 'Thought partner'],
    area: ['Strategic problem', 'Target', 'Positioning', 'Proposition', 'Big idea', 'Objective', 'Endorser', 'Channel plan', 'Measurement', 'Other'],
    decisionStatus: ['Proposed', 'Agreed', 'Draft', 'Locked', 'Revisited'],
    currentStatus: ['Draft', 'Agreed', 'Locked'],
    milestoneStatus: ['In progress', 'Submitted'],
    briefStatus: ['Draft', 'Agreed', 'Locked'],
    weekStatus: ['Not started', 'In progress', 'Submitted']
  };
  const ROW_LABELS = { decisions: 'Add a decision', evidence: 'Add a source', 'ai-log': 'Add a row', meetings: 'Add a task' };
  const AUTO_PERSON = ['proposed by', 'added by'];

  function norm(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
  const GUIDE_SET = new Set(GUIDANCE.map(norm));
  const PROMPT_SET = new Set(PROMPTS.map(norm));

  function esc(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function cellIn(text) { return String(text || '').replace(/<br\s*\/?>/gi, '\n').replace(/\\\|/g, '|').trim(); }
  function cellOut(text) { return String(text || '').trim().replace(/\|/g, '\\|').replace(/\r?\n+/g, '<br>'); }
  // A picture not uploaded yet shows from the browser. A saved one is loaded from the team's repository.
  function imgTag(preview, src) {
    if (preview) return '<img src="' + esc(preview) + '" alt="">';
    if (/^(https?:|data:|blob:)/i.test(src || '')) return '<img src="' + esc(src) + '" alt="">';
    return '<img data-repo-src="' + esc(String(src || '').replace(/^\.\//, '')) + '" alt="">';
  }
  function showImages(root) { if (window.Site.resolveImages) window.Site.resolveImages(root); }
  function plainLabel(text) { return norm(String(text || '').replace(/[*_`]/g, '')).toLowerCase(); }

  // ---------- reading Markdown into blocks ----------

  const FILLABLE = ['text', 'table', 'kv', 'list', 'image'];
  const REFERENCE_SECTIONS = ['status meanings', 'rules'];

  // On these pages the content lives in tables and lists, so every paragraph is course guidance.
  const GUIDE_PAGES = ['home', 'decisions', 'evidence', 'ai-log', 'meetings', 'milestones'];

  function parse(markdown, page) {
    const tokens = marked.lexer(markdown || '');
    const blocks = [];
    const allGuide = GUIDE_PAGES.indexOf(page) !== -1;
    let reference = false;
    let beforeSections = true;
    tokens.forEach(function (t) {
      if (t.type === 'space') return;
      if (t.type === 'heading') {
        if (t.depth >= 2) beforeSections = false;
        reference = REFERENCE_SECTIONS.indexOf(plainLabel(t.text)) !== -1;
        blocks.push({ type: 'heading', depth: t.depth, text: t.text, editable: page === 'meetings' && t.depth === 2, reference: reference });
        return;
      }
      if (reference) { blocks.push({ type: 'raw', raw: t.raw.trim(), reference: true }); return; }
      if (t.type === 'paragraph') {
        const raw = t.raw.trim();
        const image = raw.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
        if (image) { blocks.push({ type: 'image', alt: image[1], src: image[2] }); return; }
        if (/^\*\*[^*]+\*\*$/.test(raw)) { blocks.push({ type: 'label', raw: raw }); return; }
        if (GUIDE_SET.has(norm(raw)) || allGuide || (beforeSections && page === 'brief')) { blocks.push({ type: 'guide', raw: raw }); return; }
        if (PROMPT_SET.has(norm(raw))) { blocks.push({ type: 'text', value: '', prompt: raw }); return; }
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'text' && last.value) last.value += '\n\n' + raw;
        else blocks.push({ type: 'text', value: raw, prompt: '' });
      } else if (t.type === 'table') {
        const header = t.header.map(function (h) { return cellIn(h.text); });
        const rows = t.rows.map(function (r) { return r.map(function (c) { return cellIn(c.text); }); });
        if (header.length === 2 && !header[1]) blocks.push({ type: 'kv', header: header, rows: rows });
        else blocks.push({ type: 'table', header: header, rows: rows });
      } else if (t.type === 'list') {
        blocks.push({ type: 'list', ordered: t.ordered, items: t.items.map(function (i) { return i.text.trim(); }) });
      } else {
        blocks.push({ type: 'raw', raw: t.raw.trim() });
      }
    });
    // A section with nothing to fill in gets an empty text box.
    const out = [];
    let open = false, fillable = false;
    function close() { if (open && !fillable) out.push({ type: 'text', value: '', prompt: '' }); }
    blocks.forEach(function (b) {
      if (b.type === 'heading') { close(); open = b.depth >= 2 && !b.reference; fillable = false; }
      else if (FILLABLE.indexOf(b.type) !== -1) fillable = true;
      out.push(b);
    });
    close();
    return out;
  }

  // A row counts as filled in when any cell other than the ID, the person, or the status has text.
  function hasContent(b, row) {
    return row.some(function (cell, i) { return cell && !b.auto[i] && plainLabel(b.header[i]) !== 'status'; });
  }

  // ---------- writing blocks back to Markdown ----------

  function tableOut(header, rows) {
    const lines = ['| ' + header.map(cellOut).join(' | ') + ' |', '|' + header.map(function () { return '---|'; }).join('')];
    rows.forEach(function (r) { lines.push('| ' + header.map(function (h, i) { return cellOut(r[i]); }).join(' | ') + ' |'); });
    return lines.join('\n');
  }

  function serialize(blocks) {
    const parts = [];
    blocks.forEach(function (b) {
      if (b.type === 'heading') parts.push('#'.repeat(b.depth) + ' ' + norm(b.text));
      else if (b.type === 'text') { const v = String(b.value || '').trim(); if (v) parts.push(v); else if (b.prompt) parts.push(b.prompt); }
      else if (b.type === 'guide' || b.type === 'label' || b.type === 'raw') parts.push(b.raw);
      else if (b.type === 'image') parts.push('![' + norm(b.alt).replace(/[\[\]]/g, '') + '](' + b.src + ')');
      else if (b.type === 'kv') parts.push(tableOut(b.header, b.rows));
      else if (b.type === 'table') {
        const keep = b.fixed ? b.rows : b.rows.filter(function (r) { return hasContent(b, r); });
        const rows = keep.length ? keep : [b.header.map(function () { return ''; })];
        parts.push(tableOut(b.header, rows));
      } else if (b.type === 'list') {
        const items = b.items.map(function (i) { return norm(i); }).filter(Boolean);
        if (!items.length) parts.push(b.ordered ? '1.' : '- ');
        else parts.push(items.map(function (item, i) { return (b.ordered ? (i + 1) + '. ' : '- ') + item; }).join('\n'));
      }
    });
    return parts.join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
  }

  // ---------- the editor ----------

  // options: { container, markdown, page, isWeek, me, onDirty, images: [] }
  function Editor(options) {
    this.o = options;
    this.page = options.page;
    this.blocks = parse(options.markdown, options.page);
    this.pending = {};   // images to upload: path -> base64
    this.prepare();
    this.listen();
    this.render();
  }

  Editor.prototype.listen = function () {
    const self = this;
    const root = this.o.container;
    root.addEventListener('input', function (e) {
      if (e.target.tagName === 'TEXTAREA') autoGrow(e.target);
      self.read(e.target);
    });
    root.addEventListener('change', function (e) { self.read(e.target); });
  };

  Editor.prototype.prepare = function () {
    const page = this.page;
    this.blocks.forEach(function (b) {
      if (b.type !== 'table') return;
      const h = b.header.map(plainLabel);
      b.fixed = page === 'home' && h[0] === 'decision';
      b.autoId = h[0] === 'id';
      b.auto = h.map(function (name, i) { return (i === 0 && b.autoId) || AUTO_PERSON.indexOf(name) !== -1; });
      b.newestFirst = page === 'decisions' && b.autoId;
    });
  };

  Editor.prototype.choicesFor = function (column, block) {
    const name = plainLabel(column);
    if (name === 'mode' || name === 'ai mode') return CHOICES.mode;
    if (name === 'area' && this.page === 'decisions') return CHOICES.area;
    if (name === 'status') {
      if (block && block.type === 'table' && block.fixed) return CHOICES.currentStatus;
      if (this.page === 'decisions') return CHOICES.decisionStatus;
      if (this.page === 'milestones') return CHOICES.weekStatus;
      if (this.page === 'brief') return CHOICES.briefStatus;
      if (this.o.isWeek) return CHOICES.milestoneStatus;
    }
    return null;
  };

  Editor.prototype.field = function (value, choices, attrs, long) {
    if (choices) {
      const list = choices.indexOf(value) === -1 && value ? [value].concat(choices) : choices;
      return '<select ' + attrs + '><option value=""></option>' + list.map(function (c) {
        return '<option' + (c === value ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('') + '</select>';
    }
    if (long) return '<textarea rows="2" ' + attrs + '>' + esc(value) + '</textarea>';
    return '<input type="text" value="' + esc(value) + '" ' + attrs + '>';
  };

  Editor.prototype.render = function () {
    const self = this;
    let html = '';
    this.blocks.forEach(function (b, bi) {
      if (b.type === 'heading') {
        if (b.editable) {
          html += '<div class="ed-section-head"><input class="ed-heading" data-b="' + bi + '" data-f="text" value="' + esc(b.text) + '" aria-label="Meeting name">' +
            '<button type="button" class="ed-link danger" data-act="remove-section" data-b="' + bi + '">Remove this meeting</button></div>';
        } else {
          html += '<h' + b.depth + ' class="ed-h">' + esc(b.text) + '</h' + b.depth + '>';
        }
        if (self.page === 'meetings' && b.depth === 1) html += '<p><button type="button" class="button" data-act="add-meeting">Add a meeting</button></p>';
      } else if (b.type === 'guide') {
        html += '<div class="ed-guide">' + DOMPurify.sanitize(marked.parse(b.raw)) + '</div>';
      } else if (b.type === 'label') {
        html += '<div class="ed-label">' + DOMPurify.sanitize(marked.parseInline(b.raw)) + '</div>';
      } else if (b.type === 'raw') {
        html += '<div class="ed-raw">' + DOMPurify.sanitize(marked.parse(b.raw)) + (b.reference ? '' : '<div class="ed-note">Kept as it is.</div>') + '</div>';
      } else if (b.type === 'text') {
        html += '<textarea class="ed-text" data-b="' + bi + '" data-f="value" rows="3" placeholder="' + esc(b.prompt || 'Write here') + '">' + esc(b.value) + '</textarea>' +
          '<div class="ed-tools"><span class="ed-note">Start a line with a dash for a bullet point.</span>' +
          '<button type="button" class="ed-link" data-act="add-image" data-b="' + bi + '">Add an image</button></div>';
      } else if (b.type === 'image') {
        html += '<div class="ed-image">' + imgTag(b.preview, b.src) + '<div class="ed-image-side">' +
          '<label>Caption <input type="text" data-b="' + bi + '" data-f="alt" value="' + esc(b.alt) + '"></label>' +
          '<button type="button" class="ed-link danger" data-act="remove-block" data-b="' + bi + '">Remove image</button></div></div>';
      } else if (b.type === 'kv') {
        html += '<div class="ed-kv">';
        b.rows.forEach(function (r, ri) {
          const fixed = self.o.fixedRows && self.o.fixedRows[plainLabel(r[0])];
          if (fixed) {
            // Shown, never edited. The saved page keeps this line exactly as it was.
            html += '<div class="ed-kv-row"><span>' + esc(r[0]) + '</span><div class="ed-fixed">' + esc(fixed.value || r[1]) +
              (fixed.note ? '<small class="ed-fixed-note">' + esc(fixed.note) + '</small>' : '') + '</div></div>';
            return;
          }
          html += '<label class="ed-kv-row"><span>' + esc(r[0]) + '</span>' +
            self.field(r[1], self.choicesFor(r[0], b), 'data-b="' + bi + '" data-r="' + ri + '" data-c="1"', false) + '</label>';
        });
        html += '</div>';
      } else if (b.type === 'list') {
        html += '<div class="ed-list">';
        b.items.forEach(function (item, ii) {
          html += '<div class="ed-list-row"><span class="ed-bullet">' + (b.ordered ? (ii + 1) + '.' : '&bull;') + '</span>' +
            '<input type="text" data-b="' + bi + '" data-i="' + ii + '" value="' + esc(item) + '">' +
            '<button type="button" class="ed-x" title="Remove" aria-label="Remove item" data-act="remove-item" data-b="' + bi + '" data-i="' + ii + '">&times;</button></div>';
        });
        html += '<button type="button" class="ed-link" data-act="add-item" data-b="' + bi + '">Add an item</button></div>';
      } else if (b.type === 'table') {
        html += self.tableHtml(b, bi);
      }
    });
    this.o.container.innerHTML = html;
    showImages(this.o.container);
    this.wire();
  };

  Editor.prototype.tableHtml = function (b, bi) {
    const self = this;
    const wide = b.header.length > 4;
    const addLabel = ROW_LABELS[this.page] && (wide || this.page === 'meetings') ? ROW_LABELS[this.page] : 'Add a row';
    const addButton = b.fixed ? '' : '<button type="button" class="button small" data-act="add-row" data-b="' + bi + '">' + esc(addLabel) + '</button>';
    let html = '';
    if (wide) {
      html += '<div class="ed-cards">' + (b.newestFirst ? addButton : '');
      b.rows.forEach(function (r, ri) {
        html += '<div class="ed-card"><div class="ed-card-head"><strong>' + esc(b.autoId ? (r[0] || 'New') : 'Row ' + (ri + 1)) + '</strong>' +
          (b.fixed ? '' : '<button type="button" class="ed-link danger" data-act="remove-row" data-b="' + bi + '" data-r="' + ri + '">Delete</button>') + '</div><div class="ed-card-grid">';
        b.header.forEach(function (h, ci) {
          if (b.autoId && ci === 0) return;
          const long = !self.choicesFor(h, b) && plainLabel(h) !== 'week';
          if (b.auto[ci]) {
            html += '<label class="ed-cell"><span>' + esc(h) + '</span><div class="ed-fixed">' + esc(Site.app ? Site.app.nameOf(r[ci]) : r[ci]) + '</div></label>';
          } else {
            html += '<label class="ed-cell' + (long ? ' wide' : '') + '"><span>' + esc(h) + '</span>' + self.field(r[ci], self.choicesFor(h, b), 'data-b="' + bi + '" data-r="' + ri + '" data-c="' + ci + '"', long) + '</label>';
          }
        });
        html += '</div></div>';
      });
      html += (b.newestFirst ? '' : addButton) + '</div>';
      return html;
    }
    html += '<div class="table-wrap"><table class="ed-grid"><thead><tr>' + b.header.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + (b.fixed ? '' : '<th></th>') + '</tr></thead><tbody>';
    b.rows.forEach(function (r, ri) {
      html += '<tr>' + b.header.map(function (h, ci) {
        if (b.fixed && ci === 0) return '<td class="ed-fixed-cell">' + esc(r[ci]) + '</td>';
        if (b.auto[ci]) return '<td class="ed-fixed-cell">' + esc(Site.app ? Site.app.nameOf(r[ci]) : r[ci]) + '</td>';
        return '<td>' + self.field(r[ci], self.choicesFor(h, b), 'data-b="' + bi + '" data-r="' + ri + '" data-c="' + ci + '"', !self.choicesFor(h, b)) + '</td>';
      }).join('') + (b.fixed ? '' : '<td><button type="button" class="ed-x" title="Delete row" aria-label="Delete row" data-act="remove-row" data-b="' + bi + '" data-r="' + ri + '">&times;</button></td>') + '</tr>';
    });
    html += '</tbody></table></div>' + addButton;
    return html;
  };

  Editor.prototype.wire = function () {
    const self = this;
    const root = this.o.container;
    root.querySelectorAll('textarea').forEach(autoGrow);
    root.querySelectorAll('[data-act]').forEach(function (button) {
      button.addEventListener('click', function () { self.act(button.dataset.act, Number(button.dataset.b), button.dataset); });
    });
  };

  Editor.prototype.read = function (el) {
    if (!el.dataset || el.dataset.b === undefined) return;
    const b = this.blocks[Number(el.dataset.b)];
    if (!b) return;
    if (el.dataset.f) b[el.dataset.f] = el.value;
    else if (el.dataset.i !== undefined) b.items[Number(el.dataset.i)] = el.value;
    else if (el.dataset.r !== undefined) b.rows[Number(el.dataset.r)][Number(el.dataset.c)] = el.value;
    this.dirty();
  };

  Editor.prototype.dirty = function () { this.changed = true; if (this.o.onDirty) this.o.onDirty(); };

  Editor.prototype.act = function (action, bi, data) {
    const b = this.blocks[bi];
    if (action === 'add-row') {
      const row = b.header.map(function () { return ''; });
      if (b.autoId) {
        const filled = b.rows.filter(function (r) { return hasContent(b, r); });
        const prefix = (b.rows.map(function (r) { return (String(r[0]).match(/^([A-Z]+)\d+$/) || [])[1]; }).find(Boolean)) || (this.page === 'evidence' ? 'E' : 'D');
        const max = filled.reduce(function (m, r) { const n = parseInt((String(r[0]).match(/\d+$/) || ['0'])[0], 10); return Math.max(m, isNaN(n) ? 0 : n); }, 0);
        row[0] = prefix + (max + 1);
        b.rows = filled;
      }
      const me = this.o.me ? '@' + this.o.me : '';
      b.header.forEach(function (h, i) { if (AUTO_PERSON.indexOf(plainLabel(h)) !== -1) row[i] = me; });
      const status = b.header.map(plainLabel).indexOf('status');
      if (status !== -1 && this.page === 'decisions') row[status] = 'Proposed';
      if (b.newestFirst) b.rows.unshift(row); else b.rows.push(row);
    } else if (action === 'remove-row') {
      b.rows.splice(Number(data.r), 1);
    } else if (action === 'add-item') {
      b.items.push('');
    } else if (action === 'remove-item') {
      b.items.splice(Number(data.i), 1);
      if (!b.items.length) b.items.push('');
    } else if (action === 'remove-block') {
      if (b.type === 'image' && this.pending[b.src]) delete this.pending[b.src];
      this.blocks.splice(bi, 1);
    } else if (action === 'add-image') {
      this.pickImage(bi);
      return;
    } else if (action === 'add-meeting') {
      const week = (Site.app && Site.app.currentWeek && Site.app.currentWeek()) || '';
      const group = [
        { type: 'heading', depth: 2, text: (week ? 'Week ' + week + ', ' : '') + 'meeting', editable: true },
        { type: 'kv', header: ['', ''], rows: [['Attended', ''], ['Led by', '']] },
        { type: 'label', raw: '**Decided**' },
        { type: 'list', ordered: false, items: [''] },
        { type: 'label', raw: '**Tasks**' },
        { type: 'table', header: ['Who', 'Task', 'By'], rows: [['', '', '']] }
      ];
      let at = bi + 1;
      while (at < this.blocks.length && this.blocks[at].type !== 'heading') at++;
      Array.prototype.splice.apply(this.blocks, [at, 0].concat(group));
      this.prepare();
    } else if (action === 'remove-section') {
      let end = bi + 1;
      while (end < this.blocks.length && !(this.blocks[end].type === 'heading' && this.blocks[end].depth <= b.depth)) end++;
      this.blocks.splice(bi, end - bi);
    }
    this.dirty();
    const y = window.scrollY;
    this.render();
    window.scrollTo(0, y);
  };

  Editor.prototype.pickImage = function (afterIndex) {
    const self = this;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp';
    input.addEventListener('change', function () {
      const file = input.files && input.files[0];
      if (!file) return;
      shrink(file).then(function (result) {
        const path = 'images/' + self.page + '-' + Date.now() + '.' + result.ext;
        self.pending[path] = result.base64;
        self.blocks.splice(afterIndex + 1, 0, { type: 'image', alt: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), src: path, preview: result.dataUrl });
        self.dirty();
        const y = window.scrollY;
        self.render();
        window.scrollTo(0, y);
      }).catch(function () { window.alert('That image could not be read. Try a PNG or JPG file.'); });
    });
    input.click();
  };

  Editor.prototype.markdown = function () { return serialize(this.blocks); };
  Editor.prototype.images = function () {
    const self = this;
    return Object.keys(this.pending).filter(function (path) { return self.blocks.some(function (b) { return b.type === 'image' && b.src === path; }); })
      .map(function (path) { return { path: path, base64: self.pending[path] }; });
  };

  // Large photos are reduced to 1600 pixels wide so pages stay quick to load.
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function () {
        const dataUrl = String(reader.result);
        if (file.type === 'image/gif' || file.size < 600 * 1024) {
          resolve({ dataUrl: dataUrl, base64: dataUrl.split(',')[1], ext: (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg') });
          return;
        }
        const img = new Image();
        img.onerror = reject;
        img.onload = function () {
          const scale = Math.min(1, 1600 / img.width);
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          const out = canvas.toDataURL('image/jpeg', 0.85);
          resolve({ dataUrl: out, base64: out.split(',')[1], ext: 'jpg' });
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  function autoGrow(el) { el.style.height = 'auto'; el.style.height = Math.max(el.scrollHeight + 2, 40) + 'px'; }

  // ---------- the slide editor ----------

  function SlideEditor(options) {
    this.o = options;
    this.page = 'deck';
    this.pending = {};
    this.slides = String(options.markdown || '').replace(/\r\n/g, '\n').split(/\n-{3,}\s*\n/).map(parseSlide);
    if (!this.slides.length) this.slides.push({ level: 2, title: '', body: '', images: [], notes: '' });
    this.render();
  }

  function parseSlide(block) {
    const parts = block.split(/^Note:\s*$/m);
    const lines = parts[0].trim().split('\n');
    const slide = { level: 2, title: '', body: '', images: [], notes: (parts.slice(1).join('\n') || '').trim() };
    const rest = [];
    lines.forEach(function (line) {
      const heading = line.match(/^(#{1,3})\s+(.*)$/);
      const image = line.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (heading && !slide.title) { slide.level = heading[1].length; slide.title = heading[2].trim(); }
      else if (image) slide.images.push({ alt: image[1], src: image[2] });
      else rest.push(line);
    });
    slide.body = rest.join('\n').trim();
    return slide;
  }

  SlideEditor.prototype.render = function () {
    const self = this;
    let html = '<p class="ed-guide">Each card is one slide. Start a line with a dash for a bullet point. Speaker notes appear only in the speaker view.</p>';
    this.slides.forEach(function (s, i) {
      html += '<div class="ed-card ed-slide"><div class="ed-card-head"><strong>Slide ' + (i + 1) + '</strong><span>' +
        (i > 0 ? '<button type="button" class="ed-link" data-act="up" data-s="' + i + '">Move up</button>' : '') +
        (i < self.slides.length - 1 ? '<button type="button" class="ed-link" data-act="down" data-s="' + i + '">Move down</button>' : '') +
        '<button type="button" class="ed-link danger" data-act="delete" data-s="' + i + '">Delete</button></span></div>' +
        '<label class="ed-cell wide"><span>Title</span><input type="text" data-s="' + i + '" data-f="title" value="' + esc(s.title) + '"></label>' +
        '<label class="ed-cell wide"><span>Text</span><textarea rows="3" data-s="' + i + '" data-f="body">' + esc(s.body) + '</textarea></label>' +
        '<div class="ed-slide-images">' + s.images.map(function (img, k) {
          return '<div class="ed-thumb">' + imgTag(img.preview, img.src) + '<button type="button" class="ed-link danger" data-act="remove-image" data-s="' + i + '" data-k="' + k + '">Remove</button></div>';
        }).join('') + '<button type="button" class="ed-link" data-act="add-image" data-s="' + i + '">Add an image</button></div>' +
        '<label class="ed-cell wide"><span>Speaker notes</span><textarea rows="2" data-s="' + i + '" data-f="notes">' + esc(s.notes) + '</textarea></label>' +
        '<button type="button" class="ed-link" data-act="add" data-s="' + i + '">Add a slide after this one</button></div>';
    });
    this.o.container.innerHTML = html;
    showImages(this.o.container);
    this.o.container.querySelectorAll('textarea').forEach(autoGrow);
    this.o.container.addEventListener('input', function (e) {
      const el = e.target;
      if (el.tagName === 'TEXTAREA') autoGrow(el);
      if (el.dataset.s !== undefined && el.dataset.f) { self.slides[Number(el.dataset.s)][el.dataset.f] = el.value; self.dirty(); }
    });
    this.o.container.querySelectorAll('[data-act]').forEach(function (button) {
      button.addEventListener('click', function () { self.act(button.dataset.act, Number(button.dataset.s), button.dataset); });
    });
  };

  SlideEditor.prototype.dirty = Editor.prototype.dirty;

  SlideEditor.prototype.act = function (action, i, data) {
    const self = this;
    const slides = this.slides;
    if (action === 'up') slides.splice(i - 1, 0, slides.splice(i, 1)[0]);
    else if (action === 'down') slides.splice(i + 1, 0, slides.splice(i, 1)[0]);
    else if (action === 'delete') { slides.splice(i, 1); if (!slides.length) slides.push({ level: 2, title: '', body: '', images: [], notes: '' }); }
    else if (action === 'add') slides.splice(i + 1, 0, { level: 2, title: '', body: '', images: [], notes: '' });
    else if (action === 'remove-image') slides[i].images.splice(Number(data.k), 1);
    else if (action === 'add-image') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/gif,image/webp';
      input.addEventListener('change', function () {
        const file = input.files && input.files[0];
        if (!file) return;
        shrink(file).then(function (result) {
          const path = 'images/deck-' + Date.now() + '.' + result.ext;
          self.pending[path] = result.base64;
          slides[i].images.push({ alt: '', src: path, preview: result.dataUrl });
          self.dirty(); self.redraw();
        });
      });
      input.click();
      return;
    }
    this.dirty();
    this.redraw();
  };

  SlideEditor.prototype.redraw = function () {
    const y = window.scrollY;
    const fresh = this.o.container.cloneNode(false);
    this.o.container.parentNode.replaceChild(fresh, this.o.container);
    this.o.container = fresh;
    this.render();
    window.scrollTo(0, y);
  };

  SlideEditor.prototype.markdown = function () {
    return this.slides.map(function (s) {
      const parts = [];
      parts.push('#'.repeat(s.level || 2) + ' ' + (norm(s.title) || 'Untitled slide'));
      if (s.body.trim()) parts.push(s.body.trim());
      s.images.forEach(function (img) { parts.push('![' + norm(img.alt) + '](' + img.src + ')'); });
      if (s.notes.trim()) parts.push('Note:\n' + s.notes.trim());
      return parts.join('\n\n');
    }).join('\n\n---\n\n') + '\n';
  };

  SlideEditor.prototype.images = function () {
    const self = this;
    const used = {};
    this.slides.forEach(function (s) { s.images.forEach(function (img) { used[img.src] = true; }); });
    return Object.keys(this.pending).filter(function (p) { return used[p]; }).map(function (p) { return { path: p, base64: self.pending[p] }; });
  };

  Site.Editor = Editor;
  Site.SlideEditor = SlideEditor;
  Site.editorParts = { parse: parse, serialize: serialize };
})(window.Site);
