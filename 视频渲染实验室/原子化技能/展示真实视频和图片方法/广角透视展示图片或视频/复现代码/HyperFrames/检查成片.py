"""本地成片检查与接触表生成；需要 Python、Pillow、FFmpeg/FFprobe。"""
from pathlib import Path
from PIL import Image, ImageDraw
import subprocess
import json
import hashlib
import os
import math

root = Path(__file__).resolve().parent
out = root / 'outputs'
movie = out / '广角透视图片展示_广角色差增强_平面原图.mp4'
frames = out / '检查帧'
config = json.loads((root / 'config.json').read_text('utf-8-sig'))
ffmpeg = os.environ.get('FFMPEG_PATH', 'ffmpeg')
ffprobe = os.environ.get('FFPROBE_PATH', 'ffprobe')

def run(command):
    return subprocess.run(command, check=True, capture_output=True, encoding='utf-8')

info = json.loads(run([ffprobe, '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(movie)]).stdout)
video = next(s for s in info['streams'] if s['codec_type'] == 'video')
assert video['width'] == config['width'] and video['height'] == config['height']
assert not any(s['codec_type'] == 'audio' for s in info['streams'])
assert int(video['nb_frames']) == round(config['duration'] * config['fps'])
assert abs(float(video['duration']) - config['duration']) <= 1/config['fps']
assert video['pix_fmt'] == 'yuv420p' and video['color_range'] == 'tv'
run([ffmpeg, '-hide_banner', '-v', 'error', '-i', str(movie), '-f', 'null', '-'])
(out/'媒体流验收.json').write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding='utf8')

source_file = root / '素材来源.json'
if source_file.exists():
    sources = json.loads(source_file.read_text('utf-8-sig'))
    for item in sources:
        actual = hashlib.sha256((root/item['local']).read_bytes()).hexdigest().upper()
        assert actual == item['sha256'], item['id']

def contact(items, destination):
    result = Image.new('RGB', (1280, 384*math.ceil(len(items)/2)), '#eeeade')
    draw = ImageDraw.Draw(result)
    for i, (file, label) in enumerate(items):
        image = Image.open(file).convert('RGB').resize((640,360))
        x,y = i%2*640, i//2*384
        result.paste(image,(x,y))
        draw.text((x+12,y+365),label,fill='#111111')
    result.save(destination, quality=93)

keyframes = sorted((f for f in frames.glob('*.png') if f.stem.endswith('s') and f.stem[:-1].replace('.','',1).isdigit()),key=lambda f:float(f.stem[:-1]))
contact([(f,f.stem) for f in keyframes], frames/'复刻关键帧接触表.jpg')
effect_frames=[(frames/f'{t:.3f}s.png',label) for t,label in [(0.,'Wide angle - fine CRT phosphor'),(1.1,'Wide angle - subtle RGB shift'),(8.056,'Flat - untreated source'),(10.6,'Browser - untreated source')]]
if all(f.exists() for f,_ in effect_frames):
    contact(effect_frames,frames/'广角显像管与平面原图对照.jpg')
playback = frames/'成片轮播核对'
playback.mkdir(exist_ok=True)
samples=[]
seen=set()
flat_end = config['duration']*.38
shrink_end = config['duration']*.50
hold = config['hold']
for k in range(math.ceil((config['duration']-flat_end)/hold)):
    t = flat_end + k*hold + min(.4,hold*.35)
    if t < shrink_end or t >= config['duration']-1/config['fps']:
        continue
    index=(3+k)%len(config['media'])
    file=playback/f'{t:.3f}s.jpg'
    run([ffmpeg,'-hide_banner','-loglevel','error','-y','-ss',str(t),'-i',str(movie),'-frames:v','1','-vf','scale=640:360',str(file)])
    samples.append((file,f'IMG-{index+1:02d}  {t:.3f}s'))
    seen.add(index)
if samples:
    contact(samples, frames/'十张素材实际轮播接触表.jpg')
timeline=json.loads((frames/'时间线验收.json').read_text('utf8'))
assert timeline['deterministicSeek'] and not timeline['browserErrors']
effect_states={round(s['time'],3):s for s in timeline['states']}
assert effect_states[.8]['rgbEvent']==0
assert effect_states[1.1]['rgbEvent']>.99
assert effect_states[1.5]['rgbEvent']==0
assert effect_states[1.1]['crtResolution']==config['crtResolution']
assert effect_states[0.]['crtStage']==1
assert effect_states[8.056]['crtStage']==0
assert effect_states[10.6]['crtStage']==0
assert all(timeline['stageEffectCheck'].values())
report={'fullDecode':'passed','width':video['width'],'height':video['height'],
        'fps':video['avg_frame_rate'],'frames':int(video['nb_frames']),
        'duration':float(video['duration']),'audioStreams':0,
        'deterministicSeek':True,'crtResolution':config['crtResolution'],'rgbShift':config['rgbShift'],
        'rgbPulseCheck':{str(t):effect_states[t]['rgbEvent'] for t in [.8,1.1,1.5]},
        'stageEffectCheck':timeline['stageEffectCheck'],
        'fullySettledPlaybackItems':sorted(i+1 for i in seen),
        'allInputsAppearInSettledPlayback':len(seen)==len(config['media']),
        'fileBytes':movie.stat().st_size,'sha256':hashlib.sha256(movie.read_bytes()).hexdigest()}
(out/'最终文件检查.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
print(json.dumps(report,ensure_ascii=False,indent=2))
