import { strWidth } from './width.js';

// A single-line text field (used in the status bar for names, search, ...).
// handleKey returns 'submit', 'cancel', 'change' or null.
export class LineInput {
  constructor(value = '') {
    this.value = value;
    this.pos = value.length;
  }

  insert(s) {
    this.value = this.value.slice(0, this.pos) + s + this.value.slice(this.pos);
    this.pos += s.length;
  }

  handleKey(k) {
    if (k.name === 'paste') {
      this.insert(k.text.split(/\r?\n/)[0]);
      return 'change';
    }
    if (k.name === 'enter' && !k.alt) return 'submit';
    if (k.name === 'escape') return 'cancel';
    if (k.alt) return null;
    if (k.ctrl) {
      if (k.name === 'u') {
        this.value = '';
        this.pos = 0;
        return 'change';
      }
      if (k.name === 'a') this.pos = 0;
      if (k.name === 'e') this.pos = this.value.length;
      return null;
    }
    switch (k.name) {
      case 'backspace':
        if (this.pos === 0) return null;
        this.value = this.value.slice(0, this.pos - 1) + this.value.slice(this.pos);
        this.pos--;
        return 'change';
      case 'delete':
        if (this.pos >= this.value.length) return null;
        this.value = this.value.slice(0, this.pos) + this.value.slice(this.pos + 1);
        return 'change';
      case 'left': this.pos = Math.max(0, this.pos - 1); return null;
      case 'right': this.pos = Math.min(this.value.length, this.pos + 1); return null;
      case 'home': this.pos = 0; return null;
      case 'end': this.pos = this.value.length; return null;
    }
    if (k.ch) {
      this.insert(k.ch);
      return 'change';
    }
    return null;
  }

  // Draw at (x, y) within w columns, scrolled so the cursor stays visible.
  render(scr, x, y, w, style) {
    const before = this.value.slice(0, this.pos);
    let start = 0;
    while (strWidth(this.value.slice(start, this.pos)) > w - 1) start++;
    scr.text(x, y, this.value.slice(start), style, w);
    return { x: x + strWidth(before.slice(start)), y };
  }
}
