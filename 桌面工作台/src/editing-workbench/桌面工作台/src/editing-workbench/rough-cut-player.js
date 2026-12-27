/**
 * 粗剪播放器
 * 支持黄色区域跳过的智能视频播放器
 */

class RoughCutPlayer {
  constructor(videoElement) {
    this.video = videoElement;
    this.yellowRegions = []; // 黄色区域（建议删除）
    this.blueRegions = []; // 蓝色区域（保留）

    this.isPlaying = false;
    this.currentTime = 0;
    this.duration = 0;

    // 监听器
    this.onTimeUpdateCallback = null;
    this.onPlayCallback = null;
    this.onPauseCallback = null;

    this.init();
  }

  /**
   * 初始化
   */
  init() {
    // 监听视频事件
    this.video.addEventListener('loadedmetadata', () => {
      this.duration = this.video.duration;
      console.log(`[Player] 视频时长: ${this.duration.toFixed(2)}s`);
    });

    this.video.addEventListener('timeupdate', () => {
      this.currentTime = this.video.currentTime;

      // 检查是否进入黄色区域
      if (this.isPlaying) {
        this.checkYellowRegionSkip();
      }

      // 触发回调
      if (this.onTimeUpdateCallback) {
        this.onTimeUpdateCallback(this.currentTime);
      }
    });

    this.video.addEventListener('play', () => {
      this.isPlaying = true;
      if (this.onPlayCallback) this.onPlayCallback();
    });

    this.video.addEventListener('pause', () => {
      this.isPlaying = false;
      if (this.onPauseCallback) this.onPauseCallback();
    });

    this.video.addEventListener('ended', () => {
      this.isPlaying = false;
      if (this.onPauseCallback) this.onPauseCallback();
    });
  }

  /**
   * 检查并跳过黄色区域
   */
  checkYellowRegionSkip() {
    const time = this.currentTime;

    // 查找当前时间所在的黄色区域
    const inRegion = this.yellowRegions.find(
      region => time >= region.start && time < region.end
    );

    if (inRegion) {
      console.log(`[Player] 跳过黄色区域: ${inRegion.start.toFixed(2)} -> ${inRegion.end.toFixed(2)}`);

      // 跳转到黄色区域右边
      this.seekTo(inRegion.end);
    }
  }

  /**
   * 设置黄色区域
   */
  setYellowRegions(regions) {
    // 按开始时间排序
    this.yellowRegions = regions.sort((a, b) => a.start - b.start);

    // 计算蓝色区域（保留部分）
    this.calculateBlueRegions();

    console.log(`[Player] 设置了 ${this.yellowRegions.length} 个黄色区域`);
  }

  /**
   * 计算蓝色区域（保留部分）
   */
  calculateBlueRegions() {
    this.blueRegions = [];

    if (this.yellowRegions.length === 0) {
      // 没有删除区域，整个视频都是保留
      this.blueRegions.push({
        start: 0,
        end: this.duration,
        duration: this.duration
      });
      return;
    }

    let lastEnd = 0;

    for (const yellow of this.yellowRegions) {
      if (yellow.start > lastEnd) {
        // 在黄色区域之前有蓝色区域
        this.blueRegions.push({
          start: lastEnd,
          end: yellow.start,
          duration: yellow.start - lastEnd
        });
      }
      lastEnd = yellow.end;
    }

    // 最后一个黄色区域之后
    if (lastEnd < this.duration) {
      this.blueRegions.push({
        start: lastEnd,
        end: this.duration,
        duration: this.duration - lastEnd
      });
    }

    console.log(`[Player] 计算出 ${this.blueRegions.length} 个蓝色区域`);
  }

  /**
   * 添加黄色区域
   */
  addYellowRegion(start, end, reason = '') {
    const region = {
      id: `yellow_${Date.now()}_${Math.random()}`,
      start: start,
      end: end,
      duration: end - start,
      reason: reason,
      adjustable: true
    };

    this.yellowRegions.push(region);
    this.yellowRegions.sort((a, b) => a.start - b.start);
    this.calculateBlueRegions();

    console.log(`[Player] 添加黄色区域: ${start.toFixed(2)} -> ${end.toFixed(2)}`);
    return region;
  }

  /**
   * 删除黄色区域
   */
  removeYellowRegion(regionId) {
    const index = this.yellowRegions.findIndex(r => r.id === regionId);
    if (index !== -1) {
      this.yellowRegions.splice(index, 1);
      this.calculateBlueRegions();
      console.log(`[Player] 删除黄色区域: ${regionId}`);
      return true;
    }
    return false;
  }

  /**
   * 调整黄色区域边界
   */
  adjustYellowRegion(regionId, newStart, newEnd) {
    const region = this.yellowRegions.find(r => r.id === regionId);
    if (!region) return false;

    // 验证边界
    if (newStart < 0 || newEnd > this.duration || newStart >= newEnd) {
      console.warn('[Player] 无效的区域边界');
      return false;
    }

    region.start = newStart;
    region.end = newEnd;
    region.duration = newEnd - newStart;

    this.yellowRegions.sort((a, b) => a.start - b.start);
    this.calculateBlueRegions();

    console.log(`[Player] 调整区域 ${regionId}: ${newStart.toFixed(3)} -> ${newEnd.toFixed(3)}`);
    return true;
  }

  /**
   * 微调黄色区域左边界（毫秒级）
   */
  adjustLeftBoundary(regionId, deltaMs) {
    const region = this.yellowRegions.find(r => r.id === regionId);
    if (!region) return false;

    const newStart = region.start + (deltaMs / 1000);
    return this.adjustYellowRegion(regionId, newStart, region.end);
  }

  /**
   * 微调黄色区域右边界（毫秒级）
   */
  adjustRightBoundary(regionId, deltaMs) {
    const region = this.yellowRegions.find(r => r.id === regionId);
    if (!region) return false;

    const newEnd = region.end + (deltaMs / 1000);
    return this.adjustYellowRegion(regionId, region.start, newEnd);
  }

  /**
   * 播放
   */
  play() {
    this.video.play();
  }

  /**
   * 暂停
   */
  pause() {
    this.video.pause();
  }

  /**
   * 跳转到指定时间
   */
  seekTo(time) {
    if (time >= 0 && time <= this.duration) {
      this.video.currentTime = time;
    }
  }

  /**
   * 获取有效时长（剪辑后的总时长）
   */
  getEffectiveDuration() {
    return this.blueRegions.reduce((sum, region) => sum + region.duration, 0);
  }

  /**
   * 将原始时间转换为有效时间（剪辑后的时间）
   */
  originalToEffectiveTime(originalTime) {
    let effectiveTime = 0;

    for (const blue of this.blueRegions) {
      if (originalTime < blue.start) {
        break;
      } else if (originalTime <= blue.end) {
        effectiveTime += (originalTime - blue.start);
        break;
      } else {
        effectiveTime += blue.duration;
      }
    }

    return effectiveTime;
  }

  /**
   * 将有效时间转换为原始时间
   */
  effectiveToOriginalTime(effectiveTime) {
    let accumulated = 0;

    for (const blue of this.blueRegions) {
      if (effectiveTime <= accumulated + blue.duration) {
        return blue.start + (effectiveTime - accumulated);
      }
      accumulated += blue.duration;
    }

    return this.duration;
  }

  /**
   * 获取统计信息
   */
  getStats() {
    const totalDuration = this.duration;
    const deletedDuration = this.yellowRegions.reduce((sum, r) => sum + r.duration, 0);
    const effectiveDuration = this.getEffectiveDuration();

    return {
      totalDuration,
      deletedDuration,
      effectiveDuration,
      deletionRate: (deletedDuration / totalDuration * 100).toFixed(1) + '%',
      yellowRegionsCount: this.yellowRegions.length,
      blueRegionsCount: this.blueRegions.length
    };
  }

  /**
   * 确认剪辑（准备导出数据）
   */
  confirmCut() {
    console.log('[Player] 确认剪辑');

    const stats = this.getStats();
    console.log('剪辑统计:', stats);

    return {
      yellowRegions: this.yellowRegions,
      blueRegions: this.blueRegions,
      stats: stats
    };
  }

  /**
   * 监听时间更新
   */
  onTimeUpdate(callback) {
    this.onTimeUpdateCallback = callback;
  }

  /**
   * 监听播放
   */
  onPlay(callback) {
    this.onPlayCallback = callback;
  }

  /**
   * 监听暂停
   */
  onPause(callback) {
    this.onPauseCallback = callback;
  }
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = RoughCutPlayer;
}
