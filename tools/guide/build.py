#!/usr/bin/env python3
"""Build the camplan user guide: screenshots with numbered callouts, TH and EN.

Usage:  python3 tools/guide/build.py [APP_URL]
        APP_URL defaults to http://localhost:8765/index.html (serve the repo root with `php -S` or any static server).

Writes guide/img/<shot>-<lang>.webp and guide/data.js, then prints a coverage report:
every visible button / input / select / link / tab in the app (Basic and Advanced) must be explained
by a callout in some shot, or be listed in TEXT_ONLY / EXCLUDE below.
"""
import io, json, os, sys
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'guide')
APP = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/index.html'
BASE_Q = 'w=10&l=5&h=3&ch=2&n=12&k=3&br=optitrack&md=x13'
SCALE = 2

HIDE = '#tip{display:none!important} #usage{display:none!important} *{caret-color:transparent!important}'
TALL = ('.app-shell,.sidebar,.main-content{height:auto!important;overflow:visible!important}'
        '.sb-scroll,.workspace-stage{overflow:visible!important;height:auto!important}')

# keys documented in the guide text only (no picture), with the reason
TEXT_ONLY = {
    '#usage': 'public counter, hidden until 100 plans; explained in the top-bar text',
    '#linkBox': 'appears only when the browser blocks copying; explained with the link button',
}
# not documented on purpose
EXCLUDE = {'#pmOn', '#pmPass', '#pmGo', '#pmForm'}  # Prima Motion internal mode (password protected)

# A callout: (selector or None, TH title, TH text, EN title, EN text).
# selector None = a numbered note without a box (gestures, tips).
def C(sel, tt, td, et, ed):
    return {'sel': sel, 'th': [tt, td], 'en': [et, ed]}


# ---------------------------------------------------------------- shots
# steps: list of ('js', code) | ('click', sel) | ('check', sel) | ('select', sel, value) | ('run',) | ('wait', ms)
SHOTS = []


def shot(id, part, th, en, adv, clip, callouts, steps=(), tall=True, query='', intro=None, pad=8):
    SHOTS.append(dict(id=id, part=part, title={'th': th, 'en': en}, adv=adv, clip=clip, callouts=callouts,
                      steps=list(steps), tall=tall, query=query, intro=intro or {'th': '', 'en': ''}, pad=pad))


def I(th, en):
    return {'th': th, 'en': en}


# ---------- QUICK GUIDE (Basic mode)
shot('q-screen', 'quick', 'หน้าจอหลัก', 'The main screen', False, None, [
    C('#sidebarEl', 'แผงตั้งค่า', 'กรอกขนาดห้อง เลือกรุ่นและจำนวนกล้องที่นี่', 'Settings panel', 'Enter the room size and choose the camera model and count here'),
    C('#run', 'ปุ่มคำนวณตำแหน่งกล้อง', 'กดหลังตั้งค่าเสร็จ แอปจะหาตำแหน่งและทิศของกล้องให้', 'Optimise camera positions', 'Press after setting up; the app finds camera positions and aim'),
    C('#cards', 'การ์ดผลลัพธ์', 'ตัวเลขสรุปว่ากล้องเห็นพื้นที่ได้แค่ไหน', 'Result cards', 'Summary numbers of how well the cameras cover the room'),
    C('.viewer-body', 'ภาพห้องและกล้อง', 'ภาพ 3D ของห้อง กล้อง และพื้นที่ที่กล้องเห็น', 'Room and camera view', '3D view of the room, the cameras and the area they see'),
    C('#wsTabs', 'แท็บงาน', 'สลับระหว่างผลลัพธ์ ทดสอบด้วยหุ่นคน และหน้าเทียบ', 'Work tabs', 'Switch between results, the person test and comparisons'),
], steps=[('run',)], tall=False,
    intro=I('แอปมีสองโหมด: Basic (ค่าเริ่มต้น) แสดงเฉพาะสิ่งที่จำเป็น และ Advanced แสดงค่าตั้งและเครื่องมือทั้งหมด Quick guide นี้ใช้โหมด Basic ถ้าอยากลองทำไปพร้อมกันในแอป กดปุ่มรูปหนังสือที่แถบด้านบน แล้วเลือก "เริ่ม tutorial ทีละขั้น"',
            'The app has two modes: Basic (default) shows only what you need, Advanced shows every setting and tool. This quick guide uses Basic mode. To follow along inside the app, press the book button in the top bar and choose "Start the step-by-step tutorial".'))

shot('q-room', 'quick', '1. ตั้งขนาดห้อง', '1. Set the room size', False, '#sidebarEl .sb-group:nth-of-type(2)', [
    C('#inW', 'W (กว้าง)', 'ความกว้างห้องตามแกน x หน่วยเมตร', 'W (width)', 'Room width along x, in metres'),
    C('#inL', 'L (ยาว)', 'ความยาวห้องตามแกน y', 'L (length)', 'Room length along y'),
    C('#inH', 'H (สูง)', 'ความสูงถึงเพดานหรือจุดที่ติดกล้องได้สูงสุด', 'H (height)', 'Height to the ceiling, or the highest point you can mount a camera'),
    C('#inCapH', 'ความสูงใช้งาน', 'ความสูงที่ต้องจับ marker ได้ เช่น 2 m สำหรับการเดิน 2.5–3 m สำหรับกระโดดหรือยกแขนเหนือหัว', 'Working height', 'Height up to which markers must be tracked, e.g. 2 m for walking, 2.5–3 m for jumps or overhead movement'),
], intro=I('เริ่มจากปุ่มห้องสำเร็จรูปในหมวด "เริ่มต้นเร็ว" ด้านบนก็ได้ แล้วค่อยแก้ตัวเลข ช่องตัวเลขพิมพ์ได้ หรือกดปุ่ม + − ข้างช่อง',
           'You can start from a ready-made room under "Quick start" above and then edit the numbers. Type in a box or use the + − buttons beside it.'))

shot('q-cam', 'quick', '2. เลือกกล้องและจำนวน', '2. Choose the camera and count', False, '#sidebarEl .sb-group:nth-of-type(3)', [
    C('#brand', 'Brand', 'ยี่ห้อกล้อง', 'Brand', 'Camera brand'),
    C('#model', 'รุ่น', 'รุ่นกล้อง แอปใช้ FOV ความละเอียด และระยะจากสเปกของผู้ผลิต', 'Model', 'Camera model; the app uses its FOV, resolution and range from the manufacturer spec'),
    C('#specLine', 'สเปกกล้อง', 'สรุปสเปกที่ใช้คำนวณ: ความละเอียด FOV อัตราเฟรม และขนาด pixel ที่ระยะ 5 m', 'Camera spec', 'The spec used for the calculation: resolution, FOV, frame rate and pixel size at 5 m'),
    C('#inN', 'จำนวนกล้อง', 'จำนวนกล้องที่จะติดตั้ง', 'Number of cameras', 'How many cameras you will install'),
], steps=[('run',)])

shot('q-run', 'quick', '3. กดคำนวณ', '3. Optimise', False, '.sb-footer', [
    C('#run', 'คำนวณตำแหน่งกล้อง', 'กดแล้วรอแถบความคืบหน้าเต็ม ใช้เวลาไม่กี่วินาที ถ้าแก้ค่าในแผงตั้งค่าหลังกด แอปจะเตือนให้กดใหม่', 'Optimise camera positions', 'Press and wait for the progress bar to fill (a few seconds). If you change a setting afterwards, the app asks you to press it again'),
    C('#copyLink', 'คัดลอกลิงก์', 'คัดลอกลิงก์ที่เก็บค่าทั้งหมดไว้ ส่งให้คนอื่นเปิดแล้วได้แผนเดียวกัน', 'Copy link', 'Copies a link that stores every setting; whoever opens it gets the same plan'),
    C('#prog', 'แถบความคืบหน้า', 'แสดงว่าการคำนวณไปถึงไหนแล้ว', 'Progress bar', 'Shows how far the optimisation has got'),
], steps=[('run',)], tall=False, pad=6)

shot('q-result', 'quick', '4. อ่านผล', '4. Read the result', False, '.workspace-stage', [
    C('#cards .card:nth-child(1)', 'Capture volume', 'ปริมาตรที่กล้องเห็นครบตามเกณฑ์ (ค่าเริ่มต้น 3 กล้องขึ้นไป) และเป็นกี่ % ของพื้นที่ที่ต้องการ', 'Capture volume', 'Volume seen by enough cameras (3 or more by default) and its share of the required area'),
    C('#cards .card:nth-child(2)', 'ส่วนแกนกลาง', '% ของพื้นที่ด้านในที่ผ่านเกณฑ์ ส่วนนี้ควรใกล้ 100%', 'Core coverage', 'Share of the inner area that meets the threshold; this should be close to 100%'),
    C('#cards .card:nth-child(3)', 'แถบขอบ', '% ของแถบริมขอบพื้นที่ที่ผ่านเกณฑ์ ตรงขอบมักได้น้อยกว่าตรงกลาง', 'Edge coverage', 'Share of the outer band that meets the threshold; edges are usually weaker than the centre'),
    C('#slice', 'ระดับความสูงของแผ่นสี', 'เลื่อนเพื่อดูความครอบคลุมที่ความสูงต่างๆ', 'Slice height', 'Slide to see coverage at different heights'),
    C('#legend', 'สีของแผ่น', 'สีบอกว่าแต่ละจุดเห็นได้กี่กล้อง สีเหลืองคือไม่ถึงเกณฑ์ สีม่วงเข้มคือเห็นหลายกล้อง', 'Slice colours', 'Colour shows how many cameras see each spot: yellow is below the threshold, dark purple is many cameras'),
], steps=[('run',)], tall=False,
    intro=I('ในภาพ 3D ลากพื้นที่ว่างเพื่อหมุน ใช้ลูกกลิ้งเพื่อซูม และลากจุดกล้องเพื่อย้ายกล้องเอง',
            'In the 3D view, drag empty space to rotate, scroll to zoom, and drag a camera dot to move it yourself.'))

shot('q-person', 'quick', '5. ทดสอบกับหุ่นคน', '5. Test with a person', False, '#mqPanel', [
    C('#mqOn', 'แสดงหุ่นคน', 'ใส่หุ่นคนที่ติด marker 39 จุดลงในห้อง เพื่อดูว่าร่างกายบังกล้องจน marker หายหรือไม่', 'Show the mannequin', 'Puts a person with 39 markers in the room to check whether the body blocks cameras and markers get lost'),
    C('#mqMode', 'ท่าทาง', 'ยืนนิ่ง กระโดด (CMJ) หรือเดิน', 'Motion', 'Standing, jumping (CMJ) or walking'),
    C('#mqPlay', 'เล่น', 'เล่นการเคลื่อนไหวทีละเฟรม', 'Play', 'Plays the movement frame by frame'),
    C('#mqCards', 'ผลการบดบัง', 'จำนวน marker ที่ติดตามได้ และ marker ที่หลุด (เห็นน้อยกว่า 2 กล้อง)', 'Occlusion results', 'How many markers are tracked and which ones drop out (seen by fewer than 2 cameras)'),
], steps=[('run',), ('click', '[data-tab="occlusion"]'), ('check', '#mqOn'), ('select', '#mqMode', 'cmj'), ('wait', 1500)],
    intro=I('เปิดแท็บรูปคน (ปุ่มที่สองในกลุ่มแท็บงานด้านบน)', 'Open the person tab (second button in the work tabs at the top).'))

shot('q-share', 'quick', '6. เทียบจำนวนกล้องและแชร์', '6. Compare and share', False, '#cmpPanel', [
    C('#cmpNs', 'จำนวนกล้องที่จะเทียบ', 'ใส่ 2–5 ค่า คั่นด้วยจุลภาค เช่น 6, 8, 10', 'Camera counts', 'Enter 2–5 values separated by commas, e.g. 6, 8, 10'),
    C('#cmpGo', 'เทียบ', 'คำนวณทุกจำนวนด้วยห้องและการตั้งค่าเดียวกัน', 'Compare', 'Optimises every count with the same room and settings'),
    C('#cmpOut', 'ผลเทียบ', 'ปริมาตร ความครอบคลุม error ที่คาดการณ์ และ marker ที่หลุด ของแต่ละจำนวนกล้อง กด "เปิดแผน" เพื่อดูแผนนั้น', 'Comparison', 'Volume, coverage, predicted error and lost markers for each count; press "Open plan" to view that plan'),
], steps=[('run',), ('click', '[data-tab="compare"]'), ('click', '#cmpGo'), ('js', 'await new Promise(r=>{const t=setInterval(()=>{if(!cmp.running){clearInterval(t);r()}},200)})')],
    intro=I('เปิดแท็บตาราง (ปุ่มสุดท้ายในกลุ่มแท็บงาน) เพื่อตอบคำถามว่ากล้องกี่ตัวพอ เมื่อได้แผนที่ต้องการแล้ว กดปุ่มลิงก์ข้างปุ่มคำนวณเพื่อส่งแผนให้คนอื่น',
            'Open the table tab (last work tab) to answer "how many cameras are enough?". When you have the plan you want, press the link button next to Optimise to share it.'))

# ---------- FULL GUIDE (Advanced mode unless noted)
shot('f-top', 'full', 'แถบด้านบน', 'Top bar', True, '.workspace-toolbar', [
    C('#btnToggleSidebar', 'ซ่อน/แสดงแผงตั้งค่า', 'ให้ภาพกว้างขึ้นเวลานำเสนอ', 'Hide/show settings', 'Gives the view more room when presenting'),
    C('[data-act="view"][data-v="opt"]', 'ตำแหน่งที่ปรับแล้ว', 'ผลจาก optimizer หลังกดคำนวณ', 'Optimised positions', 'The optimizer result after you press Optimise'),
    C('[data-act="view"][data-v="base"]', 'วางเรียงรอบห้อง', 'จุดเริ่มต้นก่อนปรับ: กล้องห่างเท่ากันตามความยาวรอบห้อง หันเข้ากลางห้อง ใช้เทียบว่า optimizer ช่วยได้แค่ไหน', 'Perimeter layout', 'The starting point: cameras evenly spaced around the room, aimed at the centre; use it to see what the optimizer gained'),
    C('[data-act="view"][data-v="man"]', 'ตำแหน่งที่ปรับเอง', 'แผนที่คุณแก้เอง โดยลากกล้องหรือใช้ slider เริ่มจากแผนที่เปิดอยู่ ผลคำนวณใหม่ทันที', 'Manual positions', 'Your own edits (drag cameras or use the sliders), starting from the plan on screen; results update immediately'),
    C('[data-tab="overview"]', 'แท็บผลลัพธ์', 'การ์ดผล ภาพ 3D/2D และการแก้กล้องทีละตัว', 'Results tab', 'Result cards, 3D/2D view and per-camera editing'),
    C('[data-tab="occlusion"]', 'แท็บหุ่นคน', 'ทดสอบว่าร่างกายบังกล้องจน marker หายหรือไม่', 'Person tab', 'Tests whether the body blocks cameras and markers get lost'),
    C('[data-tab="marker"]', 'แท็บ marker (Advanced)', 'ทดสอบ marker จุดเดียว และหา anchor marker สำหรับ Motive', 'Marker tab (Advanced)', 'Single-marker test and anchor markers for Motive'),
    C('[data-tab="compare"]', 'แท็บเทียบ', 'เทียบจำนวนกล้อง เทียบ A/B และตารางตำแหน่งกล้อง', 'Compare tab', 'Camera-count comparison, A/B comparison and the camera table'),
    C('label.tgl:has(#advMode)', 'โหมด Advanced', 'เปิดเพื่อแสดงค่าตั้งและเครื่องมือทั้งหมด แอปจำโหมดล่าสุดไว้', 'Advanced mode', 'Turn on to show every setting and tool; the app remembers your choice'),
    C('#btnGuide', 'คู่มือและ tutorial', 'เมนูสำหรับเริ่ม tutorial ทีละขั้นในแอป หรือเปิดคู่มือนี้ ผู้ใช้ครั้งแรกจะเห็นกล่องชวนเริ่ม tutorial ที่มุมขวาล่าง', 'Guide and tutorial', 'Menu to start the step-by-step tutorial in the app or open this guide; first-time visitors see an invitation at the bottom right'),
    C('#btnDisc', 'ข้อจำกัดและวิธีคำนวณ', 'แหล่งสเปกกล้อง สมมติฐาน และสิ่งที่โมเดลไม่ได้คำนวณ', 'Disclaimer and method', 'Spec sources, assumptions and what the model does not include'),
    C('.tb-right [role="group"]', 'ภาษา', 'สลับไทย/อังกฤษ', 'Language', 'Switch Thai/English'),
    C(None, 'ตัวนับการใช้งาน', 'เมื่อมีการกดคำนวณบนเว็บครบ 100 ครั้ง จะมีป้าย "ผู้ใช้วางแผนกล้องไปแล้ว N ครั้ง" แสดงที่แถบนี้ ไม่เก็บข้อมูลส่วนตัว', 'Usage counter', 'Once the site has been used for 100 plans, a "N camera plans made" badge appears here; no personal data is stored'),
], steps=[('run',)], tall=False, pad=0)

shot('f-room', 'full', 'ห้องและพื้นที่ใช้งาน', 'Room and capture area', True, '#sidebarEl .sb-group:nth-of-type(2)', [
    C('#inW', 'W / L / H', 'กว้าง ยาว สูงของห้อง (m) จุดอ้างอิง (0,0,0) คือมุมห้องที่พื้น', 'W / L / H', 'Room width, length and height (m); the origin (0,0,0) is a floor corner'),
    C('#inCapH', 'ความสูงใช้งาน', 'ความสูงสูงสุดที่ต้องจับ marker ได้', 'Working height', 'Highest point where markers must still be tracked'),
    C('#inMargin', 'ระยะห่างผนัง', 'พื้นที่ใช้งานเว้นจากผนังเท่านี้ทุกด้าน (กรอบเส้นประในภาพ 3D)', 'Wall margin', 'The capture area is kept this far from every wall (dashed box in 3D)'),
    C('#inEdge', 'แถบขอบ', 'ความกว้างของแถบริมขอบที่ใช้คิดการ์ด "แถบขอบ" ส่วนที่เหลือคือ "แกนกลาง"', 'Edge band', 'Width of the outer band used for the "Edge coverage" card; the rest is the "Core"'),
], steps=[('run',)], intro=I('ปุ่มห้องสำเร็จรูปในหมวด "เริ่มต้นเร็ว" ใส่ขนาดห้อง ความสูงใช้งาน และจำนวนกล้องที่ใช้บ่อยให้ทีเดียว',
                              'The ready-made rooms under "Quick start" fill in a typical room size, working height and camera count in one click.'))

shot('f-presets', 'full', 'เริ่มต้นเร็ว', 'Quick start', True, '#sidebarEl .sb-group:nth-of-type(1)', [
    C('#presets', 'ห้องสำเร็จรูป', 'ห้องวิเคราะห์การเดิน ชีวกลศาสตร์กีฬา สตูดิโอเล็ก และกรงโดรน กดแล้วแก้ต่อได้', 'Ready-made rooms', 'Gait lab, sports, small studio and drone cage; press one and edit from there'),
], steps=[('run',)])

shot('f-cam', 'full', 'กล้อง', 'Cameras', True, '#sidebarEl .sb-group:nth-of-type(3)', [
    C('#brand', 'Brand', 'ยี่ห้อกล้อง เลือก Custom เพื่อกรอก FOV และความละเอียดเอง', 'Brand', 'Camera brand; choose Custom to enter FOV and resolution yourself'),
    C('#model', 'รุ่น', 'รุ่นกล้องจากสเปกของผู้ผลิต', 'Model', 'Camera model from the manufacturer spec'),
    C('#lensWrap', 'เลนส์', 'มีเฉพาะรุ่นที่เปลี่ยนเลนส์ได้ เลนส์มุมกว้างเห็นพื้นที่กว้างขึ้นแต่ marker ในภาพเล็กลง', 'Lens', 'Only for models with lens options; a wider lens covers more but makes markers smaller in the image'),
    C('#specLine', 'สเปกที่ใช้คำนวณ', 'ความละเอียด FOV อัตราเฟรม ขนาด pixel ที่ 5 m และเลนส์', 'Spec used', 'Resolution, FOV, frame rate, pixel size at 5 m and lens'),
    C('#inN', 'จำนวนกล้อง', 'จำนวนกล้องที่จะติดตั้ง', 'Number of cameras', 'How many cameras you will install'),
    C('#inK', 'k ขั้นต่ำ', 'จำนวนกล้องขั้นต่ำที่ต้องเห็น marker จุดหนึ่ง ถึงจะนับว่าจุดนั้นอยู่ใน capture volume ค่าทั่วไปคือ 3', 'Minimum k', 'Minimum number of cameras that must see a point for it to count as captured; 3 is typical'),
    C('#inRange', 'ระยะสูงสุด', 'ระยะไกลสุดที่กล้องยังเห็น marker เว้นว่างไว้ = ใช้ค่าจากสเปก', 'Max range', 'Furthest distance a camera can still see a marker; leave empty to use the spec value'),
    C('#marker', 'ชนิด marker', 'Passive (สะท้อนแสง) หรือ Active (มีไฟในตัว) ใช้ระยะจากสเปกคนละค่า', 'Marker type', 'Passive (reflective) or Active (LED); each uses its own spec range'),
], steps=[('select', '#model', 'f13'), ('run',)], intro=I('ภาพนี้เลือก Flex 13 ซึ่งมีตัวเลือกเลนส์', 'This picture uses Flex 13, which has lens options.'))

shot('f-custom', 'full', 'กล้องที่ไม่มีในรายการ (Custom)', 'Cameras not in the list (Custom)', True, '#sidebarEl .sb-group:nth-of-type(3)', [
    C('#cHF', 'FOV แนวนอน / แนวตั้ง', 'มุมมองของกล้อง (องศา) จากสเปกของผู้ผลิต', 'Horizontal / vertical FOV', 'Camera field of view (degrees) from the manufacturer spec'),
    C('#cHR', 'ความละเอียด H / V', 'จำนวน pixel ของเซนเซอร์ ใช้คำนวณขนาด marker ในภาพ', 'Resolution H / V', 'Sensor pixels, used to compute marker size in the image'),
    C('#cVF', None, None, None, None),
    C('#cVR', None, None, None, None),
], steps=[('select', '#brand', 'custom'), ('run',)])

shot('f-pix', 'full', 'Marker และเกณฑ์ pixel', 'Marker and pixel threshold', True, '#sidebarEl .sb-group:nth-of-type(4)', [
    C('#inMk', 'ขนาด marker', 'เส้นผ่านศูนย์กลาง marker ที่ใช้จริง (mm)', 'Marker size', 'Diameter of the markers you use (mm)'),
    C('#inMinPx', 'เกณฑ์ขั้นต่ำ', 'พื้นที่ภาพ marker ขั้นต่ำ (px²) ที่กล้องยังตรวจจับได้ ค่าเริ่มต้น 4', 'Minimum threshold', 'Smallest marker image area (px²) a camera can still detect; default 4'),
    C('#usePix', 'จำกัดระยะตามขนาด pixel', 'เปิด = กล้องเห็น marker ได้ไกลสุดเท่าที่ภาพ marker ยังใหญ่กว่าเกณฑ์ marker เล็กจึงเห็นได้ใกล้กว่า', 'Limit range by pixel size', 'On = a camera sees a marker only while its image is above the threshold, so small markers are seen over shorter distances'),
    C('#pixLine', 'ระยะที่ได้', 'ระยะไกลสุดที่คำนวณได้ เทียบกับระยะจากสเปก', 'Resulting range', 'The computed maximum distance compared with the spec range'),
    C('#pixMode', 'โมเดลระยะ pixel', '"สอบเทียบกับสเปก" ปรับให้ marker 14 mm ได้ระยะตรงกับสเปกผู้ผลิต "เรขาคณิตล้วน" ไม่รวมการบานของแสง (ระยะสั้นกว่า)', 'Pixel range model', '"Calibrated to spec" matches the manufacturer range for a 14 mm marker; "Pure geometry" ignores light bloom (shorter range)'),
], steps=[('run',)])

shot('f-tier', 'full', 'วางเรียงรอบห้องและยึดผนัง', 'Perimeter and mounting', True, '#sidebarEl .sb-group:nth-of-type(5)', [
    C('#inTiers', 'จำนวนชั้น', 'ติดกล้อง 1–3 ระดับความสูง ห้องสูงหรือจับการเคลื่อนไหวใกล้พื้นได้ประโยชน์จาก 2 ชั้น', 'Number of tiers', 'Mount cameras at 1–3 heights; tall rooms or movement near the floor benefit from 2 tiers'),
    C('#inZHigh', 'ความสูงชั้นบน / ล่าง', 'ความสูงติดตั้งของแต่ละชั้น (m)', 'Upper / lower height', 'Mounting height of each tier (m)'),
    C('#inZLow', None, None, None, None),
    C('#stagger', 'สลับตำแหน่งระหว่างชั้น', 'กล้องชั้นบนและชั้นล่างไม่ซ้อนกันในแนวตั้ง', 'Stagger between tiers', 'Upper and lower cameras do not sit directly above each other'),
    C('#tierNote', 'สรุปการแบ่งกล้อง', 'จำนวนกล้องในแต่ละชั้นและความสูง', 'Tier summary', 'Cameras per tier and their heights'),
    C('#wallOnly', 'ติดตั้งบนผนังเท่านั้น', 'กล้องอยู่บนผนังเสมอ optimizer จะลองรูปแบบสมมาตรบนผนังก่อนแล้วค่อยปรับละเอียด ปิด = กล้องอยู่ที่ไหนในห้องก็ได้ (เช่น บนโครง truss)', 'Wall mounting only', 'Cameras stay on the walls; the optimizer first tries symmetric wall layouts, then fine-tunes. Off = cameras may be anywhere (e.g. on a truss)'),
    C('#allowRoll', 'อนุญาตแนวตั้ง (portrait)', 'ให้ optimizer หมุนกล้อง 90° ได้ เพื่อเห็นพื้นที่สูงมากขึ้น', 'Allow portrait', 'Lets the optimizer rotate cameras 90° to cover more height'),
], steps=[('select', '#inTiers', '2'), ('run',)],
    intro=I('ค่าในหมวดนี้กำหนดจุดเริ่มต้น "วางเรียงรอบห้อง" และเงื่อนไขการติดตั้งที่ optimizer ต้องทำตาม',
            'These settings define the "Perimeter layout" starting point and the mounting rules the optimizer must follow.'))

shot('f-foot', 'full', 'ปุ่มคำนวณและลิงก์', 'Optimise and link', True, '.sb-footer', [
    C('#run', 'คำนวณตำแหน่งกล้อง', 'ผลเหมือนเดิมทุกครั้งสำหรับค่าตั้งชุดเดียวกัน ลิงก์ที่แชร์จึงได้แผนเดียวกัน', 'Optimise camera positions', 'Gives the same result every time for the same settings, so shared links reproduce the plan'),
    C('#copyLink', 'คัดลอกลิงก์', 'เก็บทุกค่าตั้ง โหมด และภาษาไว้ในลิงก์ ถ้าเบราว์เซอร์ไม่ยอมให้คัดลอก จะมีช่องลิงก์ให้คัดลอกเอง', 'Copy link', 'Stores every setting, the mode and the language in the link; if the browser blocks copying, a box shows the link to copy by hand'),
    C('#prog', 'ความคืบหน้า', '', 'Progress', ''),
], steps=[('run',)], tall=False, pad=6)

shot('f-cards', 'full', 'การ์ดผลลัพธ์', 'Result cards', True, '#cards', [
    C('#cards .card:nth-child(1)', 'Capture volume', 'ปริมาตรที่เห็นครบ k กล้อง และเป็นกี่ % ของพื้นที่ที่ต้องการ (พื้นที่ใช้งาน × ความสูงใช้งาน)', 'Capture volume', 'Volume seen by at least k cameras and its share of the required space (capture area × working height)'),
    C('#cards .card:nth-child(2)', 'ส่วนแกนกลาง', '% ของพื้นที่ด้านใน (ไม่รวมแถบขอบ) ที่เห็นครบ k กล้อง', 'Core coverage', 'Share of the inner area (excluding the edge band) seen by at least k cameras'),
    C('#cards .card:nth-child(3)', 'แถบขอบ', '% ของแถบริมขอบที่เห็นครบ k กล้อง', 'Edge coverage', 'Share of the edge band seen by at least k cameras'),
    C('#cards .card:nth-child(4)', 'เทียบกับวางเรียงรอบห้อง', 'optimizer เพิ่ม capture volume ได้กี่ % เทียบกับจุดเริ่มต้น', 'Versus perimeter layout', 'How much the optimizer increased the capture volume over the starting layout'),
    C('#cards .card:nth-child(5)', 'เห็น ≥ 2 กล้อง', 'ปริมาตรที่อย่างน้อยคำนวณตำแหน่ง 3D ได้ (2 กล้องคือขั้นต่ำของ triangulation)', 'Seen by ≥ 2 cameras', 'Volume where a 3D position can at least be computed (2 cameras is the minimum for triangulation)'),
    C('#cards .card:nth-child(6)', 'จำนวนกล้องเฉลี่ยต่อจุด', 'ยิ่งมาก ยิ่งทนต่อการบังของร่างกาย', 'Mean cameras per point', 'Higher means more tolerance to the body blocking cameras'),
    C('#cards .card:nth-child(7)', 'Error 3D คาดการณ์', 'ค่าทางทฤษฎีจากมุมระหว่างกล้องและขนาด marker ในภาพ ใช้เทียบ layout เท่านั้น ไม่ใช่ความแม่นยำจริงของระบบ', 'Predicted 3D error', 'A theoretical value from camera angles and marker image size; use it to compare layouts only, not as the real system accuracy'),
], steps=[('run',)], tall=False, intro=I('โหมด Basic แสดงเฉพาะ 3 การ์ดแรก', 'Basic mode shows the first 3 cards only.'))

shot('f-tools', 'full', 'เครื่องมือของภาพ 3D', '3D view tools', True, '.viewer-bar', [
    C('[data-act="dim"][data-v="3d"]', 'มุมมอง 3D', '', '3D view', ''),
    C('[data-act="dim"][data-v="2d"]', 'แผนผัง 2D', 'มองจากด้านบนที่ระดับความสูงของแผ่นสี', '2D plan', 'Top-down plan at the slice height'),
    C('[data-act="mode"][data-v="plane"]', 'ลากย้ายบนพื้น', 'ลากจุดกล้องเพื่อย้ายตำแหน่ง x, y', 'Move on the floor plane', 'Drag a camera dot to move it in x, y'),
    C('[data-act="mode"][data-v="height"]', 'ลากปรับความสูง', 'ลากจุดกล้องขึ้นลงเพื่อเปลี่ยนความสูง (หรือกด Shift ค้างขณะลาก)', 'Drag to change height', 'Drag a camera dot up or down to change its height (or hold Shift while dragging)'),
    C('[data-act="mode"][data-v="aim"]', 'ลากหมุนทิศเล็ง', 'ลากจุดกล้องเพื่อเปลี่ยนจุดที่กล้องเล็งบนแผ่นสี (หรือกด Option/Alt ค้างขณะลาก)', 'Drag to aim', 'Drag a camera dot to move the point it aims at on the slice (or hold Option/Alt while dragging)'),
    C('[data-act="slicetog"]', 'แสดง/ซ่อนแผ่นสี', '', 'Show/hide the slice', ''),
    C('[data-act="slicemode"]', 'สีแผ่น: จำนวนกล้อง / error 3D', 'สลับให้แผ่นสีแสดง error 3D ที่คาดการณ์แทนจำนวนกล้อง', 'Slice colour: camera count / 3D error', 'Switches the slice to show predicted 3D error instead of camera count'),
    C('#modeBtns [data-act="aimc"]', 'หันเข้ากลางห้อง', 'หันกล้องที่เลือกเข้ากลางห้อง ก้มลงครึ่งหนึ่งของ FOV แนวตั้งให้ขอบบนของภาพขนานพื้น Shift+คลิก = ทุกกล้อง', 'Aim at the room centre', 'Aims the selected camera at the room centre, tilted down by half the vertical FOV so the top image edge is level. Shift+click = all cameras'),
    C('[data-act="resetview"]', 'รีเซ็ตมุมมอง', 'กลับไปมุมกล้องและซูมเริ่มต้น', 'Reset view', 'Back to the default angle and zoom'),
    C('[data-act="resetman"]', 'ย้อนการแก้เอง', 'ทิ้งการแก้เองและกลับไปตำแหน่งที่ปรับแล้ว', 'Undo manual edits', 'Discards manual edits and returns to the optimised positions'),
    C('#snapSel', 'Snap', 'ลากแล้วตำแหน่ง ความสูง หรือจุดเล็ง เข้ากริด 10, 20 หรือ 50 cm นับจากมุมห้อง', 'Snap', 'Dragged positions, heights or aim points jump to a 10, 20 or 50 cm grid measured from the room corner'),
    C('[data-act="vox"][data-v="off"]', 'ซ่อน voxel', '', 'Hide voxels', ''),
    C('[data-act="vox"][data-v="all"]', 'แสดง voxel ทั้งหมด', 'จุดตัวอย่างทั้งห้อง สีตามจำนวนกล้อง', 'All voxels', 'Sample points across the room, coloured by camera count'),
    C('[data-act="vox"][data-v="ok"]', 'voxel ที่ผ่านเกณฑ์', 'เฉพาะจุดที่เห็น ≥ k กล้อง = รูปร่างของ capture volume', 'Voxels that pass', 'Only points seen by ≥ k cameras = the shape of the capture volume'),
    C('[data-act="vox"][data-v="weak"]', 'จุดอ่อน', 'เฉพาะจุดที่เห็นน้อยกว่า k กล้อง', 'Weak spots', 'Only points seen by fewer than k cameras'),
    C('[data-act="togmq"]', 'หุ่นคน', 'แสดง/ซ่อนหุ่นคน 39 marker', 'Mannequin', 'Show/hide the 39-marker person'),
    C('[data-act="togmk"]', 'marker ทดสอบ M', 'แสดงจุด M สีส้มพร้อมรังสีไปยังกล้อง ดูแท็บ marker', 'Test marker M', 'Shows the orange M dot with rays to the cameras; see the marker tab'),
    C('[data-act="toganc"]', 'anchor marker', 'แสดงตำแหน่ง anchor ที่แนะนำ (เฉพาะ OptiTrack)', 'Anchor markers', 'Shows the suggested anchor positions (OptiTrack only)'),
    C('#viewInfo', 'วิธีใช้เมาส์', 'สรุปการลาก หมุน ซูม ของมุมมองปัจจุบัน', 'Mouse help', 'Summary of drag, rotate and zoom for the current view'),
], steps=[('run',)], tall=False, pad=4)

shot('f-3d', 'full', 'ใช้เมาส์ในภาพ 3D', 'Using the mouse in 3D', True, '.viewer-body', [
    C('#stage [data-cam="0"]', 'จุดกล้อง', 'ตัวเลขคือหมายเลขกล้อง เส้นสั้นคือทิศที่กล้องเล็ง คลิกเพื่อเลือก ลากเพื่อย้าย', 'Camera dot', 'The number is the camera number and the short line its aim; click to select, drag to move'),
    C(None, 'หมุนและซูม', 'ลากพื้นที่ว่างเพื่อหมุน ใช้ลูกกลิ้งเพื่อซูม Shift+ลาก หรือคลิกขวาลาก เพื่อเลื่อนภาพ', 'Rotate and zoom', 'Drag empty space to rotate, scroll to zoom, Shift+drag or right-drag to pan'),
    C(None, 'ลากกล้อง', 'ลาก = ย้ายบนพื้น · Shift+ลาก = ปรับความสูง · Option/Alt+ลาก = หมุนทิศเล็ง การลากจะเปลี่ยนไปมุมมอง "ตำแหน่งที่ปรับเอง" ทันที', 'Dragging cameras', 'Drag = move on the floor · Shift+drag = height · Option/Alt+drag = aim. Dragging switches to "Manual positions"'),
    C(None, 'กรอบเส้นประ', 'กรอบเส้นประคือพื้นที่ใช้งาน (ห้องลบระยะห่างผนัง สูงเท่าความสูงใช้งาน)', 'Dashed box', 'The dashed box is the capture area (room minus wall margin, up to the working height)'),
], steps=[('run',)], tall=False)

shot('f-2d', 'full', 'แผนผัง 2D', '2D plan', True, '.viewer-body', [
    C('#plan', 'แผนผังจากด้านบน', 'สีแสดงความครอบคลุมที่ระดับความสูงของแผ่นสี รูปพัดคือขอบเขตที่กล้องแต่ละตัวมองเห็น ตัวเลขคือหมายเลขกล้อง', 'Top-down plan', 'Colours show coverage at the slice height; the fan shapes are each camera\'s view; numbers are camera numbers'),
], steps=[('run',), ('click', '[data-act="dim"][data-v="2d"]'), ('wait', 600)], tall=False)

shot('f-slice', 'full', 'ระดับแผ่นสีและสัญลักษณ์', 'Slice height and legend', True, '.viewer-foot', [
    C('#slice', 'ความสูงของแผ่นสี', 'เลื่อนเพื่อดูความครอบคลุมที่ความสูงใดก็ได้ ตั้งแต่พื้นถึงความสูงใช้งาน', 'Slice height', 'Slide to see coverage at any height from the floor to the working height'),
    C('#sliceLab', 'ความสูงปัจจุบัน', '', 'Current height', ''),
    C('#legend', 'สัญลักษณ์สี', 'เมื่อสลับเป็นโหมด error 3D สีจะบอก error ที่คาดการณ์เป็น mm แทน', 'Legend', 'In 3D-error mode the colours show predicted error in mm instead'),
], steps=[('run',)], tall=False, pad=4)

shot('f-sel', 'full', 'เลือกและแก้กล้องทีละตัว', 'Select and edit one camera', True, '#camSelPanel', [
    C('#chips', 'หมายเลขกล้อง', 'เลือกกล้องที่จะแก้ (หรือคลิกจุดกล้องในภาพ)', 'Camera numbers', 'Pick the camera to edit (or click its dot in the view)'),
    C('#selPanel .slgrid', 'x, y, z, yaw, pitch', 'ปรับตำแหน่งและทิศของกล้องที่เลือก yaw 0° = หันไปทาง +x, pitch บวก = ก้มลง', 'x, y, z, yaw, pitch', 'Adjust the selected camera\'s position and aim; yaw 0° = facing +x, positive pitch = tilted down'),
    C('#selActs [data-act="aimc"]', 'หันเข้ากลางห้อง', 'เหมือนปุ่มเป้าเล็งบนแถบเครื่องมือ', 'Aim at room centre', 'Same as the target button on the view toolbar'),
    C('#selActs [data-act="roll"]', 'roll 0° / 90°', 'สลับกล้องแนวนอน (landscape) กับแนวตั้ง (portrait)', 'roll 0° / 90°', 'Switches the camera between landscape and portrait'),
], steps=[('run',)])

shot('f-mq', 'full', 'ทดสอบการบดบังด้วยหุ่นคน', 'Person occlusion test', True, '#mqPanel', [
    C('#mqOn', 'แสดงหุ่นคน', 'คลิกบนแผนผัง 2D เพื่อวางหุ่น (ใน Advanced กด Shift ค้างขณะคลิก) หรือใช้ slider', 'Show the mannequin', 'Click the 2D plan to place it (in Advanced, hold Shift while clicking) or use the sliders'),
    C('#mq-x', 'x, y', 'ตำแหน่งที่หุ่นยืน (m)', 'x, y', 'Where the person stands (m)'),
    C('#mq-y', None, None, None, None),
    C('#mq-yaw', 'ทิศที่หัน', 'องศาที่หุ่นหันหน้า และทิศที่เดินในโหมดเดิน', 'Heading', 'Direction the person faces, and the walking direction'),
    C('#mq-h', 'ส่วนสูง', 'ส่วนสูงของหุ่น สัดส่วนร่างกายปรับตาม', 'Height', 'Body height; segment lengths scale with it'),
    C('#mqMode', 'ท่าทาง', 'ยืนนิ่ง (A-pose หรือ T-pose), กระโดด CMJ หรือเดินตามทิศที่หัน', 'Motion', 'Static (A-pose or T-pose), countermovement jump, or walking along the heading'),
    C('[data-act="mqcenter"]', 'วางกลางห้อง', '', 'Put it at the room centre', ''),
    C('#mq-jh', 'ความสูงกระโดด', 'เฉพาะโหมด CMJ', 'Jump height', 'CMJ only'),
    C('#mqPlay', 'เล่น / เฟรม', 'เล่นการเคลื่อนไหว หรือเลื่อนไปเฟรมที่ต้องการ', 'Play / frame', 'Play the movement or move to a given frame'),
    C('#mq-f', None, None, None, None),
    C('#mqChart', 'กราฟต่อเฟรม', 'เส้นเขียว = marker ที่ติดตามได้ เส้นแดง = marker ที่หลุด', 'Per-frame chart', 'Green = tracked markers, red = lost markers'),
    C('#mqCards', 'ผลสรุป', 'marker ที่ติดตามได้ในเฟรมนี้ มุมมองกล้องที่ถูกร่างกายบัง marker ที่หลุด เฟรมที่ครบทุกจุด และช่วงหลุดต่อเนื่องที่ยาวที่สุด', 'Summary', 'Markers tracked this frame, camera views lost to the body, dropped markers, frames with every marker, and the longest gap'),
    C('#mqPanel details', 'สถานะทั้ง 39 จุด', 'กดเพื่อดูว่าแต่ละ marker เห็นกี่กล้องและหลุดกี่เฟรม', 'Status of all 39 markers', 'Expand to see how many cameras see each marker and how many frames it was lost'),
], steps=[('run',), ('click', '[data-tab="occlusion"]'), ('check', '#mqOn'), ('select', '#mqMode', 'cmj'), ('wait', 1500)],
    intro=I('ตำแหน่ง marker ตาม OptiTrack Conventional (39) ร่างกายเป็นรูปทรงอย่างง่าย 15 ชิ้น ผลจึงบอกความเสี่ยงการบดบัง ไม่ใช่ผลจริงของคนแต่ละคน marker นับว่าติดตามได้เมื่อเห็นครบ k กล้องที่ไม่ถูกร่างกายบัง',
            'Markers follow the OptiTrack Conventional (39) set. The body is 15 simple shapes, so results show occlusion risk, not the exact result for a real person. A marker is tracked when at least k cameras see it without the body in the way.'))

shot('f-mqpose', 'full', 'ท่ายืนนิ่ง', 'Static pose', True, 'div:has(> #mqPoseWrap)', [
    C('#mqPose', 'ท่า', 'A-pose (แขนกาง 25°) หรือ T-pose (แขนตั้งฉากกับลำตัว) ใช้ในโหมดยืนนิ่ง', 'Pose', 'A-pose (arms 25° out) or T-pose (arms horizontal), for the static motion'),
], steps=[('run',), ('click', '[data-tab="occlusion"]'), ('check', '#mqOn'), ('wait', 800)], pad=6)

shot('f-mq3d', 'full', 'หุ่นคนในภาพ 3D', 'The mannequin in 3D', True, '.viewer-body', [
    C(None, 'สีของ marker', 'เขียว = เห็นครบ k กล้อง · ส้ม = เห็น 2 กล้อง · แดง = หลุด (น้อยกว่า 2 กล้อง)', 'Marker colours', 'Green = seen by k cameras · orange = 2 cameras · red = lost (fewer than 2)'),
], steps=[('run',), ('click', '[data-tab="occlusion"]'), ('check', '#mqOn'), ('wait', 1200), ('js', 'S.zoom=2.2;applyStageView&&applyStageView()'), ('wait', 400)], tall=False)

shot('f-mk', 'full', 'ทดสอบ marker จุดเดียว', 'Single-marker test', True, '#mkPanel', [
    C('#mk-x', 'ตำแหน่ง marker (x, y, z)', 'หรือลากจุด M สีส้มในภาพ 3D, คลิกบนแผนผัง 2D', 'Marker position (x, y, z)', 'Or drag the orange M dot in 3D, or click the 2D plan'),
    C('#mk-y', None, None, None, None),
    C('#mk-z', None, None, None, None),
    C('[data-act="mkreset"]', 'กลับไปกลางห้องบนพื้น', 'วาง M ที่กลางห้องบนพื้น', 'Back to room centre on floor', 'Puts M at the room centre on the floor'),
    C('[data-act="rays"]', 'รังสี', 'แสดง/ซ่อนเส้นจาก M ไปยังกล้องที่เห็น', 'Rays', 'Show/hide lines from M to the cameras that see it'),
    C('#inSig', 'Centroid σ', 'ความคลาดของการหาจุดศูนย์กลาง marker ในภาพ (px) ใช้คำนวณ error 3D ที่คาดการณ์ทุกที่ในแอป', 'Centroid σ', 'Marker centre detection noise in the image (px); used for every predicted 3D error in the app'),
    C('#mkCards', 'ผลที่จุด M', 'จำนวนกล้องที่เห็น ขนาด marker ในภาพ มุมกว้างสุดระหว่างรังสี error 3D และ residual ที่คาดการณ์', 'Results at M', 'Cameras that see it, marker image size, widest ray angle, predicted 3D error and residual'),
    C('#mkTable', 'ตารางรายกล้อง', 'สถานะ ระยะ ขนาด marker ในภาพ มุมจากแกนกล้อง และ σ⊥ ของแต่ละกล้อง', 'Per-camera table', 'Status, distance, marker image size, off-axis angle and σ⊥ for each camera'),
], steps=[('run',), ('click', '[data-tab="marker"]'), ('wait', 800)])

shot('f-anc', 'full', 'Anchor marker สำหรับ Motive', 'Anchor markers for Motive', True, '#ancPanel', [
    C('#inAncN', 'จำนวน anchor', 'จำนวนจุด anchor ที่ต้องการ', 'Number of anchors', 'How many anchor points you want'),
    C('#inAncMin', 'กล้องขั้นต่ำต่อ anchor', 'anchor แต่ละจุดต้องเห็นอย่างน้อยกี่กล้อง', 'Min. cameras per anchor', 'Minimum cameras that must see each anchor'),
    C('#inAncClr', 'ระยะห่าง', 'ระยะห่างจาก capture volume (m) เพื่อไม่ให้คนเดินชน', 'Clearance', 'Distance kept from the capture volume (m) so people do not bump into them'),
    C('#ancOn', 'แสดง anchor', 'แสดงตำแหน่งที่แนะนำในภาพ 3D และแผนผัง', 'Show anchors', 'Shows the suggested positions in 3D and on the plan'),
    C('#ancSelRow', 'เลือก anchor / รังสี', 'A1, A2, … เลือก anchor ที่จะดูรายละเอียดและไฮไลต์ในภาพ ปุ่มรังสีแสดงเส้นจาก anchor ไปยังกล้องที่เห็น', 'Pick an anchor / rays', 'A1, A2, … pick the anchor to inspect and highlight; the rays button draws lines from it to the cameras that see it'),
    C('#ancCards', 'ผลสรุป', '', 'Summary', ''),
    C('#ancTable', 'ตำแหน่ง anchor', 'พิกัดและจำนวนกล้องที่เห็นของแต่ละจุด คลิกแถวเพื่อดูรายละเอียด', 'Anchor positions', 'Coordinates and camera count for each point; click a row for details'),
], steps=[('run',), ('click', '[data-tab="marker"]'), ('check', '#ancOn'), ('wait', 1500)],
    intro=I('แนะนำตำแหน่งติด marker ถาวรนอก capture volume (บนผนังจนถึงเพดาน) ที่หลายกล้องเห็นและกระจายห่างกัน ใช้กับ Continuous Calibration ของ OptiTrack Motive',
            'Suggests fixed marker positions outside the capture volume (on the walls up to the ceiling) that many cameras see and that are spread apart, for OptiTrack Motive Continuous Calibration.'))

shot('f-cmp', 'full', 'เทียบจำนวนกล้อง', 'Compare camera counts', True, '#cmpPanel', [
    C('#cmpNs', 'จำนวนกล้อง', '2–5 ค่า ระหว่าง 2 ถึง 64', 'Camera counts', '2–5 values between 2 and 64'),
    C('#cmpGo', 'เทียบ', 'แต่ละจำนวนใช้ optimizer เดียวกับปุ่มคำนวณ ผลจึงตรงกับการคำนวณทีละจำนวน', 'Compare', 'Each count uses the same optimizer as the Optimise button, so results match running each count on its own'),
    C('#cmpView', 'ตาราง / กราฟ', 'สลับการแสดงผล', 'Table / charts', 'Switch the display'),
    C('#cmpOut', 'ผลเทียบ', 'error ที่คาดการณ์ เทียบกับแถวแรกเป็น % · marker ที่หลุดคิดจากหุ่น A-pose ยืนกลางห้อง · "เปิดแผน" เปิดแผนนั้นในแท็บผลลัพธ์', 'Comparison', 'Predicted error relative to the first row (%) · lost markers use an A-pose person at the centre · "Open plan" opens that plan in the results tab'),
    C('#cmpFoot', 'หมายเหตุ', '', 'Notes', ''),
], steps=[('run',), ('click', '[data-tab="compare"]'), ('click', '#cmpGo'), ('js', 'await new Promise(r=>{const t=setInterval(()=>{if(!cmp.running){clearInterval(t);r()}},200)})')])

shot('f-cmpchart', 'full', 'เทียบจำนวนกล้อง: กราฟ', 'Compare camera counts: charts', True, '#cmpOut', [
    C(None, 'กราฟ', 'กราฟเล็ก 5 ตัว: capture volume, % ของพื้นที่, กล้องเฉลี่ยต่อจุด, error 3D และ marker ที่หลุด', 'Charts', 'Five small charts: capture volume, % of area, mean cameras per point, 3D error and lost markers'),
], steps=[('run',), ('click', '[data-tab="compare"]'), ('click', '#cmpGo'), ('js', 'await new Promise(r=>{const t=setInterval(()=>{if(!cmp.running){clearInterval(t);r()}},200)})'), ('click', '[data-act="cmpview"][data-v="chart"]'), ('wait', 400)])

shot('f-ab', 'full', 'เทียบสองการตั้งค่า (A/B)', 'Compare two configurations (A/B)', True, '#abPanel', [
    C('#slotA', 'ช่อง A / B', 'สรุปการตั้งค่าที่บันทึกไว้', 'Slots A / B', 'Summary of the saved settings'),
    C('#slotB', None, None, None, None),
    C('#pinA', 'เก็บผลที่เห็นเป็น A', 'บันทึกผลปัจจุบันไว้ในช่อง A', 'Save current result as A', 'Saves the current result as A'),
    C('#pinB', 'เก็บผลที่เห็นเป็น B', 'แก้ค่า กดคำนวณ แล้วกดปุ่มนี้', 'Save current result as B', 'Change something, optimise, then press this'),
    C('#swapAB', 'สลับ A กับ B', '', 'Swap A and B', ''),
    C('#clearAB', 'ล้างทั้งสอง', '', 'Clear both', ''),
    C('#abCards', 'ผลเทียบ A → B', 'ทุกค่าแสดงเป็น A → B', 'A → B results', 'Every value is shown as A → B'),
], steps=[('run',), ('click', '[data-tab="compare"]'), ('click', '#pinA'), ('js', "S.inN='10';syncInputs&&syncInputs();"), ('run',), ('click', '#pinB'), ('wait', 400)])

shot('f-table', 'full', 'ตารางตำแหน่งกล้อง', 'Camera table', True, '#camTablePanel', [
    C('#camTable', 'ตำแหน่งและทิศทางกล้อง', 'จุดอ้างอิง = มุมห้องที่พื้น (x = 0, y = 0, z = 0) · yaw 0° = หันไปทาง +x · pitch บวก = ก้มลง · roll 90° = portrait ใช้เป็นแบบติดตั้งได้', 'Camera positions and orientations', 'Origin = floor corner (x = 0, y = 0, z = 0) · yaw 0° = facing +x · positive pitch = tilted down · roll 90° = portrait. Use it as the installation sheet'),
], steps=[('run',), ('click', '[data-tab="compare"]'), ('wait', 400)])

shot('f-disc', 'full', 'ข้อจำกัดและวิธีคำนวณ', 'Disclaimer and method', True, '#discModal .modal-card', [
    C('#discModal button', 'ปิด', '', 'Close', ''),
], steps=[('run',), ('click', '#btnDisc'), ('wait', 400)], tall=False,
    intro=I('ผลทั้งหมดมาจากโมเดลเรขาคณิตร่วมกับสเปกกล้อง ไม่รวมการบังจากวัตถุ (ยกเว้นหุ่นคน) แสงสะท้อน แสงรบกวน โครงยึด และคุณภาพการ calibrate ใช้เพื่อวางแผนเบื้องต้นเท่านั้น',
            'All results come from a geometric model and camera specs. They do not include occlusion by objects (except the mannequin), reflections, lighting, mounting structures or calibration quality. Use them for preliminary planning only.'))

shot('f-foot2', 'full', 'ท้ายหน้า', 'Page footer', True, 'footer > div:first-child', [
    C('footer > div:first-child', 'ลิขสิทธิ์และสัญญาอนุญาต', 'ซอร์สโค้ดเปิดภายใต้ GNU AGPL-3.0 พร้อมเงื่อนไขเพิ่มเติม ลิงก์ไปยังสัญญาอนุญาต เครื่องหมายการค้า และ GitHub', 'Copyright and licence', 'Source code is open under GNU AGPL-3.0 with additional terms; links to the licence, trademarks and GitHub'),
], steps=[('run',)], pad=6)

# ---------------------------------------------------------------- build
KEY_JS = r"""
() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false;
    for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } return true; };
  const key = (el) => {
    if (el.id) return '#' + el.id;
    const a = el.dataset.act; if (a) { const v = el.dataset.v; return 'act:' + a + (v && !/^\d+$/.test(v) ? '=' + v : ''); }
    if (el.dataset.tab) return 'tab:' + el.dataset.tab;
    if (el.dataset.preset) return 'preset';
    if (el.dataset.setlang) return 'lang';
    if (el.dataset.cam != null) return 'cam-dot';
    if (el.tagName === 'A') return 'a:' + el.getAttribute('href');
    if (el.tagName === 'SUMMARY') return 'summary:' + (el.closest('[id]') || {}).id;
    if (el.matches('label.tgl')) return 'label.tgl:' + (el.querySelector('input') || {}).id;
    return null;
  };
  const out = [];
  document.querySelectorAll('button,input,select,textarea,a[href],summary,[data-act],[data-tab],[data-cam],label.tgl').forEach((el) => {
    if (el.type === 'hidden' || !vis(el)) return; const k = key(el); if (!k) return;
    if (el.closest('label.tgl') && el.tagName === 'INPUT') return;  // counted via its label
    out.push({ k, el });
  });
  window.__keys = out;
  return [...new Set(out.map((o) => o.k))];
}
"""


def run_steps(pg, steps):
    for s in steps:
        if s[0] == 'run':
            pg.evaluate('userRun=false; run()')
            pg.wait_for_function('!S.running', timeout=180000)
            pg.wait_for_timeout(400)
        elif s[0] == 'click':
            pg.click(s[1]); pg.wait_for_timeout(250)
        elif s[0] == 'check':
            pg.check(s[1]); pg.wait_for_timeout(250)
        elif s[0] == 'select':
            pg.select_option(s[1], s[2]); pg.wait_for_timeout(250)
        elif s[0] == 'wait':
            pg.wait_for_timeout(s[1])
        elif s[0] == 'js':
            pg.evaluate('async () => { ' + s[1] + ' }'); pg.wait_for_timeout(250)


def capture(pg, sh, lang):
    q = BASE_Q + '&lang=' + lang + '&adv=' + ('1' if sh['adv'] else '0') + ('&' + sh['query'] if sh['query'] else '')
    pg.goto(APP + '?' + q); pg.wait_for_timeout(400)
    pg.add_style_tag(content=HIDE)
    run_steps(pg, sh['steps'])
    if sh['tall']:
        pg.add_style_tag(content=TALL); pg.wait_for_timeout(400)
    pg.mouse.move(2, 2); pg.wait_for_timeout(200)
    universe = pg.evaluate(KEY_JS)
    clip_sel = sh['clip']
    if clip_sel:
        loc = pg.locator(clip_sel).first
        loc.scroll_into_view_if_needed(); pg.wait_for_timeout(300)
    box = pg.evaluate("""(sel) => { const r = sel ? document.querySelector(sel).getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
      return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; }""", clip_sel.split(',')[0] if clip_sel else None)
    p = sh['pad'] if clip_sel else 0
    clip = {'x': max(0, box['x'] - p), 'y': max(0, box['y'] - p), 'width': box['w'] + 2 * p, 'height': box['h'] + 2 * p}
    marks, covered = [], set()
    for i, c in enumerate(sh['callouts']):
        if not c['sel']:
            marks.append(None); continue
        r = pg.evaluate("""(sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect();
          const ks = (window.__keys || []).filter((o) => o.el === el || el.contains(o.el)).map((o) => o.k);
          return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, ks }; }""", c['sel'])
        if not r or r['w'] < 1:
            raise SystemExit('callout target not found: %s in %s/%s' % (c['sel'], sh['id'], lang))
        covered.update(r['ks'])
        marks.append({'x': (r['x'] - clip['x']) / clip['width'], 'y': (r['y'] - clip['y']) / clip['height'],
                      'w': r['w'] / clip['width'], 'h': r['h'] / clip['height']})
    png = pg.screenshot(clip=clip, full_page=True)
    im = Image.open(io.BytesIO(png)).convert('RGB')
    name = '%s-%s.webp' % (sh['id'], lang)
    im.save(os.path.join(OUT, 'img', name), 'WEBP', quality=82, method=6)
    return dict(img='img/' + name, w=im.width, h=im.height, marks=marks), set(universe), covered


def main():
    os.makedirs(os.path.join(OUT, 'img'), exist_ok=True)
    data = {'shots': [], 'built': None}
    universe, covered = set(), set()
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=SCALE)
        pg = ctx.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for sh in SHOTS:
            item = {'id': sh['id'], 'part': sh['part'], 'title': sh['title'], 'intro': sh['intro'], 'items': [], 'img': {}}
            # callouts that share a number with the previous one (sel set, texts None) are merged into it
            num, seq = 0, []
            for c in sh['callouts']:
                if c['th'][0] is None: seq.append(num); continue
                num += 1; seq.append(num)
                item['items'].append({'n': num, 'box': bool(c['sel']), 'th': c['th'], 'en': c['en']})
            for lang in ('th', 'en'):
                info, u, cv = capture(pg, sh, lang)
                info['marks'] = [dict(m, n=seq[i]) for i, m in enumerate(info['marks']) if m]
                item['img'][lang] = info
                universe |= u; covered |= cv
            data['shots'].append(item)
            print('shot', sh['id'], 'ok')
        b.close()
    import datetime
    data['built'] = datetime.date.today().isoformat()
    with open(os.path.join(OUT, 'data.js'), 'w') as f:
        f.write('window.GUIDE = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
    # coverage report
    covered |= set(TEXT_ONLY)
    univ = {k for k in universe if k not in EXCLUDE and not k.startswith('a:') or k in covered}
    links = sorted(k for k in universe if k.startswith('a:') and k not in covered)
    missing = sorted(k for k in univ if k not in covered)
    print('\nCOVERAGE: %d / %d controls explained (%.1f%%)' % (len(univ) - len(missing), len(univ), 100 * (len(univ) - len(missing)) / max(1, len(univ))))
    if missing: print('missing:', ', '.join(missing))
    if links: print('footer links not counted:', ', '.join(links))
    print('excluded on purpose:', ', '.join(sorted(EXCLUDE)))
    if errs: print('PAGE ERRORS:', errs)


if __name__ == '__main__':
    main()
