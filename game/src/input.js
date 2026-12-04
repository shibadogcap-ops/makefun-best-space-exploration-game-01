// STARLIGHT DRIFT — input.
// Keyboard state (held + just-pressed edge detection) and mouse position/click.
// Keys are tracked by KeyboardEvent.code (KeyW, ArrowUp, Space, KeyE, KeyM,
// Escape, Enter, KeyN). All helpers are safe to call before init().

export const Input = {
  _keys: new Set(),
  _pressed: new Set(),
  _mouse: { x: 0, y: 0, inside: false },
  _pendingClick: null,
  _wheel: 0,
  _bound: false,

  init(canvas) {
    if (this._bound || !canvas) return;
    this._bound = true;
    const GAME_KEYS = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'KeyE', 'Space', 'KeyM', 'Escape', 'Enter', 'KeyN',
    ]);

    window.addEventListener('keydown', (ev) => {
      if (GAME_KEYS.has(ev.code)) ev.preventDefault();
      if (ev.repeat) return;
      this._keys.add(ev.code);
      this._pressed.add(ev.code);
    });
    window.addEventListener('keyup', (ev) => {
      this._keys.delete(ev.code);
    });
    window.addEventListener('blur', () => {
      this._keys.clear();
    });

    const toLocal = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / (rect.width || canvas.width);
      const scaleY = canvas.height / (rect.height || canvas.height);
      return {
        x: (ev.clientX - rect.left) * scaleX,
        y: (ev.clientY - rect.top) * scaleY,
      };
    };
    canvas.addEventListener('mousemove', (ev) => {
      const p = toLocal(ev);
      this._mouse.x = p.x;
      this._mouse.y = p.y;
      this._mouse.inside = true;
    });
    canvas.addEventListener('mouseleave', () => {
      this._mouse.inside = false;
    });
    canvas.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      const p = toLocal(ev);
      this._mouse.x = p.x;
      this._mouse.y = p.y;
      this._pendingClick = { x: p.x, y: p.y };
    });
    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      this._wheel += ev.deltaY;
    }, { passive: false });
  },

  /** Is a key currently held? */
  held(code) {
    return this._keys.has(code);
  },

  /** Was a key pressed since the last frame? (edge trigger) */
  justPressed(code) {
    return this._pressed.has(code);
  },

  /** Normalized thrust axis from WASD + arrow keys. y is negative = up. */
  axis() {
    let x = 0;
    let y = 0;
    if (this.held('KeyA') || this.held('ArrowLeft')) x -= 1;
    if (this.held('KeyD') || this.held('ArrowRight')) x += 1;
    if (this.held('KeyW') || this.held('ArrowUp')) y -= 1;
    if (this.held('KeyS') || this.held('ArrowDown')) y += 1;
    if (x !== 0 && y !== 0) {
      const inv = 1 / Math.SQRT2;
      x *= inv;
      y *= inv;
    }
    return { x, y };
  },

  mouseX() {
    return this._mouse.x;
  },
  mouseY() {
    return this._mouse.y;
  },

  /** Return and clear a pending mouse click, or null. */
  consumeClick() {
    const c = this._pendingClick;
    this._pendingClick = null;
    return c;
  },

  /** Return and clear accumulated mouse-wheel delta. */
  consumeWheel() {
    const w = this._wheel;
    this._wheel = 0;
    return w;
  },

  /** Call once per frame after game logic has read inputs. */
  endFrame() {
    this._pressed.clear();
  },
};

export default Input;
