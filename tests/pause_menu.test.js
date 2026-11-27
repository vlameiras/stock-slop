import './helpers.js';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resetStorage } from './helpers.js';
import {
  getVolume, isMuted, isSfxEnabled, isUiClicksEnabled, play, playClick, resetAudio,
  setMuted, setSfxEnabled, setUiClicksEnabled, setVolume,
} from '../public/js/audio.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const origAudio = globalThis.Audio;
const origAudioContext = globalThis.AudioContext;

describe('Pause Menu & Sound Options', () => {
  afterEach(() => {
    resetAudio({ clearCache: true, resetPrefs: true });
    resetStorage();
    if (origAudio === undefined) delete globalThis.Audio;
    else globalThis.Audio = origAudio;
    if (origAudioContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = origAudioContext;
  });

  it('persists and clamps sound options (volume, sfx, uiClicks, mute) and applies them to play/playClick', () => {
    const played = [];
    globalThis.Audio = class MockAudio {
      constructor(src) {
        this.src = src;
        this.volume = 1;
        this.playbackRate = 1;
        this.currentTime = 0;
      }
      play() {
        played.push({ src: this.src, volume: this.volume });
        return Promise.resolve();
      }
    };

    const clickGains = [];
    globalThis.AudioContext = class MockAudioContext {
      constructor() {
        this.currentTime = 0;
        this.state = 'running';
        this.destination = {};
      }
      createOscillator() {
        return {
          type: '',
          frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          start() {},
          stop() {},
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime(v) { clickGains.push(v); },
            exponentialRampToValueAtTime() {},
          },
          connect() {},
        };
      }
    };

    // Defaults
    assert.equal(isMuted(), false);
    assert.equal(getVolume(), 1);
    assert.equal(isSfxEnabled(), true);
    assert.equal(isUiClicksEnabled(), true);

    // Volume clamping and persistence
    setVolume(1.5);
    assert.equal(getVolume(), 1);
    setVolume(-0.2);
    assert.equal(getVolume(), 0);
    assert.equal(localStorage.getItem('stockslop.volume'), '0');
    assert.equal(play('win', { force: true }), false);
    assert.equal(playClick(), false);

    // Volume scaling at 50%
    setVolume(0.5);
    assert.equal(getVolume(), 0.5);
    assert.equal(play('win', { force: true }), true);
    assert.equal(played.length, 1);
    assert.ok(Math.abs(played[0].volume - 0.3) < 1e-9); // win base 0.6 * 0.5

    assert.equal(playClick(), true);
    assert.equal(clickGains.length, 1);
    assert.ok(Math.abs(clickGains[0] - 0.0175) < 1e-9); // 0.035 * 0.5

    // Disabling SFX suppresses play() but allows playClick()
    setSfxEnabled(false);
    assert.equal(isSfxEnabled(), false);
    assert.equal(localStorage.getItem('stockslop.sfx'), '0');
    assert.equal(play('win', { force: true }), false);

    // Disabling UI clicks suppresses playClick() but allows play() once SFX re-enabled
    setSfxEnabled(true);
    setUiClicksEnabled(false);
    assert.equal(isUiClicksEnabled(), false);
    assert.equal(localStorage.getItem('stockslop.uiClicks'), '0');
    resetAudio();
    assert.equal(playClick(), false);
    assert.equal(play('win', { force: true }), true);

    // Master mute suppresses both
    setUiClicksEnabled(true);
    setMuted(true);
    assert.equal(play('win', { force: true }), false);
    assert.equal(playClick(), false);
  });

  it('wires pause menu button, modal, sound controls, restart action, and Esc shortcut in HTML/CSS/JS', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    assert.ok(html.includes('id="btn-pause-menu"'));
    assert.ok(html.includes('data-modal="pause"'));

    const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
    assert.ok(css.includes('.modal.compact'));
    assert.ok(css.includes('.pause-section'));
    assert.ok(css.includes('.opt-slider-wrap'));

    const ui = fs.readFileSync(path.join(ROOT, 'public/js/ui.js'), 'utf8');
    assert.ok(ui.includes('pause(s)'));
    assert.ok(ui.includes("openModal('pause')"));
    assert.ok(ui.includes("case 'resume':"));
    assert.ok(ui.includes("case 'menu-speed':"));
    assert.ok(ui.includes("case 'toggle-mute':"));
    assert.ok(ui.includes("case 'toggle-sfx':"));
    assert.ok(ui.includes("case 'toggle-clicks':"));
    assert.ok(ui.includes("case 'test-sound':"));
    assert.ok(ui.includes("case 'restart':"));
    assert.ok(ui.includes('id="opt-volume"'));
  });
});
