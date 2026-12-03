/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
const preference = 'whale-bay-shops.sound';

// Short bell and plucked-string phrases leave room for the quicker movement cues.
const phrases = {
  land: [392],
  event: [523.25, 659.25, 587.33],
  buy: [523.25, 659.25, 783.99],
  upgrade: [392, 523.25, 659.25, 1046.5],
  rent: [587.33, 392],
  market: [659.25, 783.99, 880],
  bridge: [440, 523.25],
  finish: [392, 493.88, 587.33, 783.99, 987.77],
};

// Each pawn has its own register and articulation. The bank is local to the board.
const voices = {
  crab:     { pitch:820, type:'square',   length:0.034, gain:'咔嗒嗒！', loss:'嗒…', alarm:'咔、咔嗒！' },
  whale:    { pitch:145, type:'sine',     length:0.28,  gain:'呜唔～',   loss:'呜…', alarm:'呜——呜！' },
  gull:     { pitch:995, type:'triangle', length:0.14,  gain:'啾啾！',   loss:'嘎…', alarm:'嘎啊——！' },
  octopus:  { pitch:255, type:'sine',     length:0.09,  gain:'咕噜噜！', loss:'噗…', alarm:'噗噜噜——！' },
  turtle:   { pitch:185, type:'triangle', length:0.16,  gain:'呼噜～',   loss:'呼…', alarm:'嘶——呼！' },
  seahorse: { pitch:580, type:'sine',     length:0.06,  gain:'啵啵！',   loss:'啵…', alarm:'啵、噗啵！' },
};

export function creatureReaction(species, delta, balance, eventKind) {
  if (!Object.hasOwn(voices, species) || !delta) return null;
  // Buying stock or growing a shop is an investment. Distress is for actual losses.
  if (delta < 0 && balance > 0 && ['buy', 'upgrade', 'buyout', 'supplies'].includes(eventKind)) return null;
  const mood = delta > 0 ? 'gain' : delta <= -50 || balance === 0 ? 'alarm' : 'loss';
  return { species, mood, call: voices[species][mood] };
}

function strike(context, output, start, frequency, duration, level, type, endFrequency = frequency) {
  const source = context.createOscillator();
  const envelope = context.createGain();
  source.type = type;
  source.frequency.setValueAtTime(frequency, start);
  source.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(level, start + 0.006);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(envelope).connect(output);
  source.onended = () => { source.disconnect(); envelope.disconnect(); };
  source.start(start);
  source.stop(start + duration + 0.015);
}

function play(context, output, cue, reaction) {
  const now = context.currentTime + 0.008;
  if (cue === 'creature') {
    const voice = voices[reaction?.species];
    if (!voice) return;
    const {pitch, type, length} = voice;
    const volume = type === 'square' ? 0.084 : 0.23;
    if (reaction.mood === 'gain') {
      strike(context, output, now, pitch * 0.78, length, volume, type, pitch * 1.24);
      strike(context, output, now + length + 0.035, pitch, length * 1.1, volume, type, pitch * 1.45);
    } else if (reaction.mood === 'alarm') {
      strike(context, output, now, pitch * 1.4, length, volume, type, pitch * 0.85);
      strike(context, output, now + length + 0.055, pitch * 1.28, length * 1.85, volume, type, pitch * 0.5);
    } else if (reaction.mood === 'loss') {
      strike(context, output, now, pitch, length * 1.25, volume * 0.8, type, pitch * 0.59);
    }
    return;
  }
  if (cue === 'roll' || cue === 'step') {
    // A die has a bright edge over a hollow, downward wooden knock.
    const taps = cue === 'roll' ? [0, 0.048, 0.11, 0.19, 0.29] : [0];
    taps.forEach((offset, index) => {
      const f = (cue === 'roll' ? 740 : 420) + (index % 3) * 92;
      strike(context, output, now + offset, f, 0.052, 0.19, 'triangle', f * 0.36);
      strike(context, output, now + offset, f * 2.1, 0.02, 0.045, 'sine');
    });
    return;
  }
  if (cue === 'ferry') {
    // A low, two-note harbour horn distinguishes a crossing from ordinary footsteps.
    for (const [i, frequency] of [146.83, 196].entries()) {
      const at = now + i * 0.27;
      strike(context, output, at, frequency * 0.97, 0.48, 0.19, 'triangle', frequency);
      strike(context, output, at, frequency * 1.5, 0.42, 0.075, 'sine');
    }
    return;
  }
  if (!Object.hasOwn(phrases, cue)) return;
  const notes = phrases[cue];
  const spacing = cue === 'finish' ? 0.15 : 0.095;
  notes.forEach((frequency, i) => {
    const at = now + i * spacing;
    strike(context, output, at, frequency, 0.29, 0.21, 'sine');
    strike(context, output, at, frequency * 2, 0.12, 0.048, 'triangle');
  });
}

export function attachSound(button) {
  const Audio = window.AudioContext || window.webkitAudioContext;
  let enabled = true;
  try { enabled = localStorage.getItem(preference) !== 'off'; } catch { /* optional storage */ }
  let context, output;
  function reflect() {
    const on = Boolean(Audio && enabled);
    button.disabled = !Audio;
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? '关闭游戏音效' : '开启游戏音效');
    button.title = Audio ? button.getAttribute('aria-label') : '浏览器不支持音效';
    const label = button.querySelector('[data-sound-label]');
    if (label) label.textContent = on ? '音效开' : '音效关';
  }
  function unlock() {
    if (!Audio || !enabled || document.hidden) return;
    try {
      if (!context) {
        context = new Audio({latencyHint:'interactive'});
        output = context.createGain();
        output.gain.value = 0.48;
        output.connect(context.destination);
      }
      if (context.state === 'suspended' || context.state === 'interrupted') {
        void context.resume().catch(() => {});
      }
    } catch { /* Silent play remains available on devices without an audio output. */ }
  }
  reflect();
  document.addEventListener('pointerdown', unlock, {capture:true, passive:true});
  document.addEventListener('keydown', unlock, true);
  document.addEventListener('whale-bay:sound', event => {
    if (enabled && !document.hidden && context?.state === 'running') play(context, output, event.detail?.cue, event.detail);
  });
  button.addEventListener('click', () => {
    enabled = !enabled;
    try { localStorage.setItem(preference, enabled ? 'on' : 'off'); } catch { /* optional storage */ }
    reflect();
    if (enabled) {
      unlock();
      if (context && output) {
        output.gain.value = 0.48;
        play(context, output, 'market');
      }
    } else if (output) {
      output.gain.value = 0;
    }
  });
}
