 // Daily Checklist + Pending Tasks popup shown before Punch OUT
// Load AFTER the attendance page script. app.js must be in the same folder.
(function () {
  const originalPunch = window.doPunch;
  let me, token, checklist = [], tasks = [], busy = false, step = 'tasks', acted = false;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => istDateStr();
  const read = k => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const stateKey = () => 'daily_chk_' + me + '_' + today();
  const isDaily = t => ['true', 'yes', '1'].includes(String(t.is_daily).trim().toLowerCase());
  const title = t => String(t.title || 'Untitled task').replace(/\s*\[#\]\s*/g, '').trim();

  const css = document.createElement('style');
  css.textContent = `
    #ptOverlay{position:fixed;inset:0;background:rgba(38,17,43,.5);display:none;align-items:center;justify-content:center;padding:14px;z-index:1000}
    #ptBox{background:#fff;width:100%;max-width:420px;max-height:90vh;border-radius:18px;display:flex;flex-direction:column;overflow:hidden}
    .pt-head{background:#6B21A8;color:#fff;padding:15px 18px;font-weight:700;display:flex;justify-content:space-between}
    .pt-head button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer}
    #ptBody{padding:14px 18px;overflow-y:auto}
    .pt-label{font-size:12px;font-weight:700;color:#6B21A8;text-transform:uppercase;margin:8px 0}
    .pt-row{display:flex;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid #eee;font-size:14px}
    .pt-row input{width:20px;height:20px;accent-color:#6B21A8}
    .pt-card{border:1px solid #E5E7EB;border-radius:12px;padding:11px;margin-bottom:9px;font-size:13px}
    .pt-meta{color:#6B7280;font-size:12px;margin:4px 0 8px}
    .pt-card input{width:100%;padding:9px;border:1px solid #D1D5DB;border-radius:8px;margin-bottom:7px}
    .pt-act{background:#DCFCE7;border:1px solid #86EFAC;color:#166534;border-radius:8px;padding:7px 12px;font-weight:700;cursor:pointer}
    .pt-foot{padding:12px 18px;border-top:1px solid #eee}`;
  document.head.appendChild(css);

  const overlay = document.createElement('div');
  overlay.id = 'ptOverlay';
  overlay.innerHTML = `<div id="ptBox">
      <div class="pt-head"><span>Before you Punch OUT</span><button type="button" id="ptClose">✕</button></div>
      <div id="ptBody"></div>
      <div class="pt-foot">
        <button type="button" class="btn btn-out" id="ptDone">Done &amp; Punch OUT</button>
        <button type="button" class="btn btn-blue" id="ptSkip">Skip &amp; Punch OUT</button>
      </div></div>`;
  document.body.appendChild(overlay);

  const body = overlay.querySelector('#ptBody');
  const doneBtn = overlay.querySelector('#ptDone');
  const close = () => { overlay.style.display = 'none'; };
  const finish = () => { close(); originalPunch('out'); };
  overlay.querySelector('#ptClose').onclick = close;
  const skipBtn = overlay.querySelector('#ptSkip');
  // Step 1 (tasks) moves on to the checklist; the last step punches out
  const moreSteps = () => step === 'tasks' && checklist.length > 0;
  const forward = () => {
    if (busy) return;
    if (!moreSteps()) return finish();
    step = 'checklist';
    render();
    body.scrollTop = 0;
  };
  skipBtn.onclick = forward;
  doneBtn.onclick = forward;

  function footer() {
    overlay.querySelector('.pt-head span').textContent = step === 'tasks' ? 'Your Pending Tasks' : 'Daily Checklist';
    if (moreSteps()) {
      doneBtn.textContent = 'Next: Checklist';
      skipBtn.textContent = 'Skip';
      doneBtn.style.display = acted ? '' : 'none';
      skipBtn.style.display = acted ? 'none' : '';
    } else {
      doneBtn.textContent = 'Done & Punch OUT';
      skipBtn.textContent = 'Skip & Punch OUT';
      doneBtn.style.display = skipBtn.style.display = '';
    }
  }

  // Run app.js in a separate hidden frame so it cannot clash with this page's variables
  function sessionToken() {
    return new Promise(resolve => {
      const frame = document.createElement('iframe');
      const done = value => { clearTimeout(timer); window.removeEventListener('message', onMsg); frame.remove(); resolve(value); };
      const onMsg = e => {
        if (e.source !== frame.contentWindow) return;
        const d = e.data || {};
        done(d.token && d.emp === me ? d.token : null);
      };
      const timer = setTimeout(() => done(null), 8000);
      window.addEventListener('message', onMsg);
      frame.style.display = 'none';
      frame.srcdoc = '<script src="config.js"><\/script><script src="app.js"><\/script><script>var d={};try{d={token:AppSession.getToken(),emp:(AppSession.getUser()||{}).employee_id}}catch(e){}parent.postMessage(d,"*")<\/script>';
      document.body.appendChild(frame);
    });
  }

  async function getJson(query) {
    const res = await fetch(`${API_URL}?${query}&token=${token}&_ts=${Date.now()}`, { cache: 'no-store' });
    const out = await res.json();
    if (out.status !== 'success') throw new Error(out.message || 'Load failed');
    return Array.isArray(out.data) ? out.data : ((out.data && out.data.data) || []);
  }
  async function post(data) {
    const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(Object.assign({ token }, data)) });
    const out = await res.json();
    if (out.status !== 'success') throw new Error(out.message || 'Save failed');
  }

  async function load() {
    const all = (await getJson('action=getTasks')).filter(t => t.assigned_to === me);
    checklist = all.filter(isDaily);
    tasks = all.filter(t => !isDaily(t) && t.status !== 'completed');
    const log = await getJson('action=getChecklistLog&date=' + today()).catch(() => []);
    const state = read(stateKey());
    log.forEach(r => {
      if (!r.done_at) return;
      state[r.task_id] = r.done_at;
      if (r.value !== '' && r.value !== undefined) state['val_' + r.task_id] = r.value;
    });
    write(stateKey(), state);
  }

  function column(t) {
    if (t.status === 'in_review') return 'review';
    const started = read('started_tasks_' + me)[String(t.task_id)];
    return (t.submission_status === 'rejected' || t.started_at_display || started) ? 'progress' : 'assigned';
  }

  function render() {
    const state = read(stateKey());
    let html = '';
    if (step === 'checklist') {
      html += '<div class="pt-label">Daily Checklist</div>' + checklist.map((t, i) => {
        const val = state['val_' + t.task_id];
        return `<label class="pt-row"><input type="checkbox" data-check="${i}" ${state[t.task_id] ? 'checked' : ''}>
          <span>${esc(title(t))}${val !== undefined ? ': ' + esc(val) : ''}</span></label>`;
      }).join('');
    }
    if (step === 'tasks') [['assigned', 'Assigned'], ['progress', 'In Progress'], ['review', 'Review']].forEach(([key, label]) => {
      const list = tasks.map((t, i) => [t, i]).filter(([t]) => column(t) === key);
      if (!list.length) return;
      html += `<div class="pt-label">${label}</div>` + list.map(([t, i]) => `
        <div class="pt-card"><b>${esc(title(t))}</b>
          <div class="pt-meta">${esc(t.description || '')} · Due: ${esc(t.due_date || '—')}</div>
          ${key === 'assigned'
            ? `<button type="button" class="pt-act" data-start="${i}">▶ Start</button>`
            : key === 'progress'
              ? `<input type="url" id="ptLink${i}" placeholder="Google Drive link" value="${esc(t.submission_link || '')}">
                 <button type="button" class="pt-act" data-submit="${i}">📤 Submit Work</button>`
              : `${/^https?:\/\//i.test(t.submission_link || '') ? `<p><a href="${esc(t.submission_link)}" target="_blank" rel="noopener">🔗 View submission</a></p>` : ''}
                 <button type="button" class="pt-act" data-edit="${i}">✏️ Edit Submission</button>
                 <div id="ptEdit${i}" hidden>
                   <input type="url" id="ptLink${i}" placeholder="Google Drive link" value="${esc(t.submission_link || '')}">
                   <input type="text" id="ptNote${i}" placeholder="Note (optional)" value="${esc(t.submission_note || '')}">
                   <button type="button" class="pt-act" data-submit="${i}">💾 Save Changes</button>
                   <button type="button" class="pt-act" data-cancel="1">Cancel</button>
                 </div>`}
        </div>`).join('');
    });
    body.innerHTML = html;
    footer();
  }

  async function saveCheck(i, checked) {
    const t = checklist[i], id = String(t.task_id), state = read(stateKey());
    if (checked) {
      if (/\[#\]/.test(t.title || '')) {
        const n = prompt(title(t) + ' - enter the number');
        if (n === null || n.trim() === '' || !(Number(n) >= 0)) return render();
        state['val_' + id] = Number(n);
      }
      state[id] = new Date().toISOString();
    } else {
      delete state[id];
      delete state['val_' + id];
    }
    const items = checklist.map(x => ({ task_id: String(x.task_id), title: title(x), value: state['val_' + x.task_id], done_at: state[x.task_id] || '' }));
    await post({ action: 'saveChecklistLog', log_date: today(), items });
    write(stateKey(), state);

    // Also update the history used by the Dashboard calendar
    const histKey = 'daily_chk_history_' + me, hist = read(histKey), done = {};
    items.forEach(x => { if (x.done_at) done[x.task_id] = { at: x.done_at, title: x.title, value: x.value }; });
    hist[today()] = { tasks: items.map(x => ({ id: x.task_id, title: x.title })), done };
    write(histKey, hist);
    render();
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    overlay.querySelectorAll('button').forEach(b => b.disabled = true);
    try { await action(); }
    catch (e) { alert(e.message); render(); }
    finally { busy = false; overlay.querySelectorAll('button').forEach(b => b.disabled = false); }
  }

  body.addEventListener('change', e => {
    const i = e.target.dataset.check;
    if (i !== undefined) run(() => saveCheck(Number(i), e.target.checked));
  });

  body.addEventListener('click', e => {
    const { start, submit, edit, cancel } = e.target.dataset;
    if (edit !== undefined) { // only open the fields; nothing is sent until Save Changes
      document.getElementById('ptEdit' + edit).hidden = false;
      e.target.hidden = true;
      document.getElementById('ptLink' + edit).focus();
    }
    if (cancel !== undefined) render();
    if (start !== undefined) run(async () => {
      const id = String(tasks[start].task_id);
      await post({ action: 'startTask', task_id: id });
      const started = read('started_tasks_' + me);
      started[id] = new Date().toISOString();
      write('started_tasks_' + me, started);
      acted = true;
      await load(); render();
    });
    if (submit !== undefined) run(async () => {
      const link = document.getElementById('ptLink' + submit).value.trim();
      if (!link) { alert('Please enter the Google Drive link.'); return; }
      const t = tasks[submit];
      const noteInput = document.getElementById('ptNote' + submit);
      const note = noteInput ? noteInput.value.trim() : (t.submission_note || '');
      if (t.status === 'in_review' && link === (t.submission_link || '') && note === (t.submission_note || '')) { render(); return; }
      await post({ action: 'submitTask', task_id: t.task_id, submission_link: link, submission_note: note });
      alert(t.status === 'in_review' ? 'Submission updated.' : 'Work submitted successfully.');
      acted = true;
      await load(); render();
    });
  });

  window.doPunch = async function (type) {
    if (type !== 'out') return originalPunch(type);
    me = empInfo.emp_id;
    overlay.style.display = 'flex';
    doneBtn.style.display = 'none';
    skipBtn.style.display = '';
    skipBtn.textContent = 'Skip & Punch OUT';
    overlay.querySelector('.pt-head span').textContent = 'Before you Punch OUT';
    body.innerHTML = '<p>Loading…</p>';
    token = await sessionToken();
    if (!token) {
      body.innerHTML = '<p>To see your checklist and tasks, <a href="index.html">log in to the Dashboard</a> on this phone/browser, or tap Skip.</p>';
      return;
    }
    try {
      await load();
      if (!checklist.length && !tasks.length) return finish();
      step = tasks.length ? 'tasks' : 'checklist';
      acted = false;
      render();
    } catch (e) {
      body.innerHTML = '<p>Could not load tasks: ' + esc(e.message) + '<br>Please log in again or tap Skip.</p>';
    }
  };
})();