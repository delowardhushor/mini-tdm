/* Rebindable keyboard controls. The chosen keys are saved in the browser (localStorage 'tdm_keys'), the same way the name is.
   Binds.code(action) -> the key code to check against `keys[...]`; Binds.label(action) -> what to show on screen. */
(function () {
'use strict';
const DEFS = [                                    // [action, name, default key code]
  ['fwd', 'Move forward', 'KeyW'], ['back', 'Move back', 'KeyS'], ['left', 'Move left', 'KeyA'], ['right', 'Move right', 'KeyD'],
  ['sprint', 'Sprint', 'ShiftLeft'], ['jump', 'Jump / stand up', 'Space'], ['crouch', 'Crouch', 'KeyC'], ['prone', 'Prone (lie down)', 'KeyZ'],
  ['leanL', 'Lean (peek) left', 'KeyQ'], ['leanR', 'Lean (peek) right', 'KeyE'], ['reload', 'Reload', 'KeyR'],
  ['nade', 'Grenade (hold = cook)', 'KeyG'], ['smoke', 'Smoke grenade (hold)', 'KeyT'], ['molo', 'Molotov (hold)', 'KeyB'], ['ping', 'Ping: mark a spot / enemy for your team', 'KeyX'], ['view', 'Third-person view', 'KeyV'], ['board', 'Scoreboard (hold)', 'Tab'], ['mute', 'Mute / unmute mic', 'KeyM'],
  ['use', 'Classic: pick up / revive (hold)', 'KeyF'], ['heal', 'Classic: use medkit', 'KeyH'], ['map', 'Classic: map of the island', 'KeyN'],
];
const DEFAULT = {}; for (const [a, , c] of DEFS) DEFAULT[a] = c;
const map = Object.assign({}, DEFAULT);
try {                                             // saved choices (only known actions, only string codes)
  const sv = JSON.parse(localStorage.getItem('tdm_keys') || 'null');
  if (sv && typeof sv === 'object') for (const a in DEFAULT) if (typeof sv[a] === 'string') map[a] = sv[a];
} catch (e) {}
const save = () => { try { localStorage.setItem('tdm_keys', JSON.stringify(map)); } catch (e) {} };

function label(code) {
  if (!code) return '—';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return 'NUM ' + code.slice(6).toUpperCase();
  const n = { Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT', Tab: 'TAB', CapsLock: 'CAPS',
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'ENTER', Backspace: 'BKSP' };
  return n[code] || code.toUpperCase();
}
const Binds = {
  DEFS, map, label,
  code: a => map[a],
  key: a => label(map[a]),
  capturing: false,
  set(action, code) {                              // a key can only do one thing: the action that had it gets our old key (swap)
    for (const a in map) if (a !== action && map[a] === code) map[a] = map[action];
    map[action] = code; save(); Binds.onChange && Binds.onChange();
  },
  reset() { Object.assign(map, DEFAULT); save(); Binds.onChange && Binds.onChange(); },
  onChange: null,
};
window.Binds = Binds;

/* ---- the "Controls" screen ---- */
const $ = id => document.getElementById(id);
let waiting = null;                               // action whose key we are waiting for
function render() {
  const box = $('ctlList'); if (!box) return;
  box.innerHTML = DEFS.map(([a, name]) => `<div class="crow"><span>${name}</span><button class="ckey${waiting === a ? ' wait' : ''}" data-a="${a}">${waiting === a ? 'PRESS A KEY…' : label(map[a])}</button></div>`).join('') +
    '<div class="cfix">Fixed: LEFT CLICK fire · RIGHT CLICK aim · MIDDLE CLICK ping · 1–7 / WHEEL pick weapon · CTRL also crouches · ESC pause</div>';
}
function close() { waiting = null; Binds.capturing = false; $('controls').classList.remove('on'); }
function open() { waiting = null; Binds.capturing = false; render(); $('controls').classList.add('on'); }
Binds.open = open;
addEventListener('keydown', e => {                // runs before the game's own key handler (capture phase)
  if (!waiting) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.repeat) return;
  if (e.code === 'Escape') { waiting = null; Binds.capturing = false; render(); return; }
  if (!e.code || /^(Digit[1-7]|Meta|Escape|F\d+)/.test(e.code) || e.code === 'ControlLeft') return;       // 1-7 = weapons, Ctrl = fixed crouch, F-keys belong to the browser
  const a = waiting; waiting = null; Binds.capturing = false; Binds.set(a, e.code); render();
}, true);
document.addEventListener('DOMContentLoaded', () => {
  $('ctlList').addEventListener('click', e => { const b = e.target.closest('.ckey'); if (!b) return; waiting = b.dataset.a; Binds.capturing = true; render(); });
  $('ctlReset').onclick = () => { waiting = null; Binds.capturing = false; Binds.reset(); render(); };
  $('ctlDone').onclick = close;
  for (const b of document.querySelectorAll('[data-open-controls]')) b.onclick = open;
  Binds.onChange = () => { render(); Binds.refresh && Binds.refresh(); };
});
})();
