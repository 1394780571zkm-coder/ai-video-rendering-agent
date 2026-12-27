// Non-destructive preview: keep source timestamps, seek two reusable decoders,
// and only render the edit decision list when exporting.
class SourceTimelinePlayer {
  constructor({media, activate, onBusy, onPosition, onReady, onError, onEnded}) {
    Object.assign(this, {media, activate, onBusy, onPosition, onReady, onError, onEnded});
    this.active = media[0];
    this.entries = [];
    this.epoch = 0;
    this.playing = false;
    this.position = 0;
    this.volume = 1;
    this.muted = false;
    this.rate = 1;
    this.timer = null;
    this.frame = null;
    this.prepared = false;
    for (const element of media) {
      element.addEventListener('waiting', () => {
        if (this.playing && element === this.active) this.onBusy(true, this.item?.segmentId);
      });
      element.addEventListener('playing', () => {
        if (this.playing && element === this.active) this.onBusy(false);
      });
      element.addEventListener('ended', () => {
        if (this.playing && element === this.active) this.advance();
      });
      element.addEventListener('error', () => {
        if (this.prepared && this.playing && element === this.active) this.fail(new Error('原片播放失败，请重试或检查文件是否仍在原位置。'));
      });
    }
  }

  wait(media, events, ready, signal) {
    if (signal.aborted) return Promise.reject(new DOMException('已取消', 'AbortError'));
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const clean = () => {
        clearTimeout(timeout);
        events.forEach(event => media.removeEventListener(event, check));
        media.removeEventListener('error', failed);
        signal.removeEventListener('abort', aborted);
      };
      const check = () => { if (ready()) { clean(); resolve(); } };
      const failed = () => { clean(); reject(new Error('浏览器无法解码此原片，或原片读取失败。请检查素材格式后重试。')); };
      const aborted = () => { clean(); reject(new DOMException('已取消', 'AbortError')); };
      const timeout = setTimeout(() => { clean(); reject(new Error('原片定位超过 15 秒，请点击播放重试。')); }, 15000);
      events.forEach(event => media.addEventListener(event, check));
      media.addEventListener('error', failed);
      signal.addEventListener('abort', aborted, {once:true});
      if (media.error) failed(); else check();
    });
  }

  async seek(media, seconds, signal) {
    media.pause();
    media.controls = false;
    media.preload = 'auto';
    if (media.dataset.sourceTimelineUrl !== this.url || media.dataset.mode !== 'timeline-source'
      || media.src !== new URL(this.url, location.href).href) {
      media.dataset.sourceTimelineUrl = this.url;
      media.dataset.mode = 'timeline-source';
      media.src = this.url;
      media.load();
    }
    await this.wait(media, ['loadedmetadata'], () => media.readyState >= 1, signal);
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    // MKV may report Infinity; clamp to the EDL, not the container duration.
    if (Math.abs(media.currentTime - seconds) > 0.002 || media.seeking) media.currentTime = seconds;
    await this.wait(media, ['seeked', 'canplay', 'loadeddata'],
      () => !media.seeking && media.readyState >= 2 && Math.abs(media.currentTime - seconds) < 0.05, signal);
  }

  stopClock() {
    clearInterval(this.timer);
    cancelAnimationFrame(this.frame);
    this.timer = this.frame = null;
  }

  cancel() {
    this.epoch++;
    this.controller?.abort();
    this.warmController?.abort();
    this.stopClock();
    this.playing = false;
    this.prepared = false;
    this.switching = false;
    this.warm = null;
    this.media.forEach(media => media.pause());
    this.onBusy(false);
  }

  async prepare({url, entries, position = 0, autoplay = false}) {
    this.cancel();
    const epoch = this.epoch;
    this.controller = new AbortController();
    this.entries = entries.map(entry => ({...entry}));
    this.url = url;
    this.position = Math.max(0, position);
    this.index = this.entries.findIndex(entry => this.position < entry.timelineEndMs - 0.5);
    if (this.index < 0) { this.index = 0; this.position = 0; }
    this.item = this.entries[this.index];
    if (!this.item) return false;
    this.onBusy(true, this.item.segmentId);
    try {
      const sourceMs = this.item.sourceStartMs + this.position - this.item.timelineStartMs;
      // Reuse the already loaded source, including its decoded/keyframe cache.
      const target = this.media.find(media => media.dataset.sourceTimelineUrl === url && !media.seeking
        && Math.abs(media.currentTime * 1000 - sourceMs) < 2) || this.active;
      await this.seek(target, sourceMs / 1000, this.controller.signal);
      if (epoch !== this.epoch) return false;
      this.active = target;
      this.activate(target);
      target.controls = false;
      target.volume = this.volume;
      target.muted = this.muted;
      target.playbackRate = this.rate;
      this.prepared = true;
      this.onPosition(this.position);
      this.onBusy(false);
      this.onReady(target, this.item);
      this.preloadNext();
      if (autoplay) await this.play();
      return true;
    } catch (error) {
      if (epoch === this.epoch && error.name !== 'AbortError') this.fail(error);
      return false;
    }
  }

  preloadNext() {
    this.warmController?.abort();
    const next = this.entries[this.index + 1];
    if (!next) { this.warm = null; return; }
    const media = this.media.find(element => element !== this.active);
    const controller = new AbortController();
    this.warmController = controller;
    const warm = {index:this.index + 1, media, ready:false};
    this.warm = warm;
    warm.promise = this.seek(media, next.sourceStartMs / 1000, controller.signal)
      .then(() => { warm.ready = true; return true; })
      .catch(error => { warm.error = error; return false; });
  }

  async play() {
    if (!this.prepared) return;
    const epoch = this.epoch;
    this.playing = true;
    this.active.volume = this.volume;
    this.active.muted = this.muted;
    this.active.playbackRate = this.rate;
    try {
      await this.active.play();
      if (epoch !== this.epoch || !this.playing) return;
      this.onBusy(false);
      this.startClock();
      this.onReady(this.active, this.item);
    } catch (error) {
      if (epoch === this.epoch) this.fail(new Error(`无法开始原片预览：${error.message}`));
    }
  }

  pause() {
    this.playing = false;
    this.active.pause();
    this.stopClock();
    this.onBusy(false);
  }

  startClock() {
    this.stopClock();
    const tick = () => {
      if (!this.playing || this.switching) return;
      const sourceMs = this.active.currentTime * 1000;
      if (sourceMs >= this.item.sourceEndMs - 5) { this.advance(); return; }
      this.position = this.item.timelineStartMs + Math.max(0, sourceMs - this.item.sourceStartMs);
      this.onPosition(this.position);
    };
    // The timer also enforces cut boundaries when rAF is throttled.
    this.timer = setInterval(tick, 10);
    const frame = () => { tick(); if (this.playing) this.frame = requestAnimationFrame(frame); };
    this.frame = requestAnimationFrame(frame);
  }

  async advance() {
    if (this.switching || !this.playing) return;
    this.switching = true;
    this.active.pause();
    this.stopClock();
    const epoch = this.epoch;
    const next = this.entries[this.index + 1];
    if (!next) {
      this.position = this.item.timelineEndMs;
      this.onPosition(this.position);
      this.playing = false;
      this.prepared = false;
      this.switching = false;
      this.onBusy(false);
      this.onEnded();
      return;
    }
    const warm = this.warm;
    try {
      if (!warm?.ready) this.onBusy(true, next.segmentId);
      if (!warm || !await warm.promise) throw warm?.error || new Error('下一片段未能预载，请重试。');
      if (epoch !== this.epoch) return;
      this.index++;
      this.item = next;
      this.active = warm.media;
      this.position = next.timelineStartMs;
      this.activate(this.active);
      this.active.controls = false;
      this.onPosition(this.position);
      this.switching = false;
      this.onBusy(false);
      this.onReady(this.active, this.item);
      this.preloadNext();
      if (this.playing) await this.play();
    } catch (error) {
      if (epoch === this.epoch && error.name !== 'AbortError') this.fail(error);
    }
  }

  fail(error) {
    this.pause();
    this.prepared = false;
    this.switching = false;
    this.onError(error);
  }
}
