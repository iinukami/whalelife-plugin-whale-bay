/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Some recorders emit WebM without a duration. The parent's hearing endpoint
// accepts finite audio clips, so send a mono PCM WAV with a known frame count.
async function speechWave(blob, recorded) {
  const rate = 16000;
  const limit = 30 * rate;
  let audio;
  try {
    const decoder = new OfflineAudioContext(1,1,rate);
    audio = await decoder.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('浏览器读不到这段声音，请选择带完整时长的 WAV 或 MP3 文件。');
  }
  if (!audio.length || !audio.numberOfChannels || audio.sampleRate !== rate) throw new Error('录音为空或无法转换，请重新选择音频。');
  if (!recorded && audio.length > limit) throw new Error('请选择不超过 30 秒的录音。');
  const frames = Math.min(audio.length,limit);
  const channels = Array.from({length:audio.numberOfChannels},(_,i) => audio.getChannelData(i));
  const bytes = new ArrayBuffer(44 + 2 * frames);
  const view = new DataView(bytes);
  function fourCC(offset,value) {
    for (let i=0;i<4;i++) view.setUint8(offset+i,value.charCodeAt(i));
  }
  fourCC(0,'RIFF');
  view.setUint32(4,36 + frames * 2,true);
  fourCC(8,'WAVE');
  fourCC(12,'fmt ');
  view.setUint32(16,16,true);
  view.setUint16(20,1,true); // PCM
  view.setUint16(22,1,true); // Mono
  view.setUint32(24,rate,true);
  view.setUint32(28,rate * 2,true);
  view.setUint16(32,2,true);
  view.setUint16(34,16,true);
  fourCC(36,'data');
  view.setUint32(40,frames * 2,true);
  for (let i=0;i<frames;i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i];
    sample = Math.max(-1,Math.min(1,sample / channels.length));
    view.setInt16(44 + i * 2,Math.round(sample * (sample < 0 ? 32768 : 32767)),true);
  }
  return new Blob([bytes],{type:'audio/wav'});
}

export function attachVoice(input) {
  const byId = id => document.getElementById(id);
  const tools = byId('voice-tools');
  const mic = byId('voice-mic');
  const upload = byId('voice-upload');
  const fileInput = byId('voice-file');
  const cancel = byId('voice-cancel');
  const status = byId('voice-status');
  const ready = '录音或选取 30 秒以内的音频，转写后可编辑。';
  let currentId;
  let capture;

  function show(message) {
    const recording = capture?.recorder?.state === 'recording';
    mic.textContent = recording ? '结束录音' : '录音';
    mic.disabled = !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || Boolean(capture && !recording);
    upload.disabled = Boolean(capture);
    cancel.hidden = !capture;
    status.textContent = message;
  }

  function stop(device) {
    clearTimeout(device.timer);
    if (device.recorder?.state === 'recording') device.recorder.stop();
    for (const track of device.stream?.getTracks() || []) track.stop();
  }

  function clear(message = ready) {
    const previous = capture;
    capture = null;
    if (previous) {
      previous.controller.abort();
      stop(previous);
    }
    show(message);
  }

  function begin() {
    capture = {id:currentId, controller:new AbortController()};
    return capture;
  }

  async function transcribe(blob, device) {
    show('正在准备音频…');
    try {
      const wav = await speechWave(blob, Boolean(device.recorder));
      if (device !== capture) return;
      show('正在转写…');
      const url = new URL('/plugins/games/hearing', location.origin);
      url.searchParams.set('id', device.id);
      const result = await fetch(url, {method:'POST', credentials:'same-origin', body:wav,
        headers:{'Content-Type':'audio/wav'}, signal:device.controller.signal});
      const reply = await result.json();
      if (device !== capture || device.id !== currentId) return;
      if (!result.ok || !reply.text?.trim()) throw Error(reply.error || '没有识别到文字，请重试。');
      input.value = [input.value.trimEnd(), reply.text.trim()].filter(Boolean).join(' ');
      input.dispatchEvent(new Event('input', {bubbles:true}));
      input.focus({preventScroll:true});
      capture = null;
      show(input.value.length > input.maxLength ? '转写已放入输入框，请删减至 ' + input.maxLength + ' 字后发送。' : '文字已放入输入框，请核对后发送。');
    } catch (error) {
      if (device === capture) clear(error.message || '听觉插件暂不可用。');
    }
  }

  mic.addEventListener('click', async () => {
    if (capture?.recorder?.state === 'recording') {
      stop(capture);
      show('正在准备转写…');
      return;
    }
    if (!currentId || capture) return;
    const device = begin();
    show('正在申请麦克风…');
    try {
      device.stream = await navigator.mediaDevices.getUserMedia({audio:true});
      if (device !== capture) { stop(device); return; }
      const mimeType = ['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4']
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(device.stream, mimeType ? {mimeType} : undefined);
      device.recorder = recorder;
      const chunks = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        if (device === capture) clear('麦克风录音中断，可以改选一段音频。');
      };
      recorder.onstop = () => {
        stop(device);
        if (device === capture) void transcribe(new Blob(chunks, {type:recorder.mimeType}), device);
      };
      recorder.start();
      device.timer = setTimeout(() => stop(device), 30000);
      show('录音中，最长 30 秒。');
    } catch {
      if (device === capture) clear('未能使用麦克风，可以改选一段音频。');
    }
  });
  upload.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!currentId || !file || capture) return;
    if (file.size > 8 * 1024 * 1024) {
      show('音频超过 8 MB，请选择较短的录音。');
      return;
    }
    void transcribe(file, begin());
  });
  cancel.addEventListener('click', () => clear());
  window.addEventListener('pagehide', () => clear());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && capture) clear('页面已离开，已取消本次语音。');
  });

  return function setVoiceTable(id) {
    if (id !== currentId) clear();
    currentId = id;
    tools.hidden = !id;
  };
}
