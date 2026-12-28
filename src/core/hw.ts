/** 硬件地址与常量表。汇编器把它们作为内置符号，手册也由它生成。 */

export const MEM = {
  CODE: 0x0000,
  DATA: 0x4000,
  SCREEN: 0x8000,
  TILES: 0xa000,
  MAP: 0xc000,
  SPRITES: 0xc400,
  PALETTE: 0xc500,
  IO: 0xc600,
  SAVE: 0xc680,
  MUSIC: 0xc700,
  RAM: 0xd000,
} as const;

/** 存档区的大小，起始于 SAVERAM */
export const SAVE_SIZE = 64;

export const W = 128;
export const H = 128;
/** 每帧扫描线：先 32 行消隐，再 128 行可见 */
export const LINES = 160;
export const CYCLES_PER_LINE = 512;
export const CYCLES_PER_FRAME = LINES * CYCLES_PER_LINE;
export const FPS = 60;

export interface HwSym {
  name: string;
  value: number;
  group: string;
  desc: string;
}
const s = (group: string, name: string, value: number, desc: string): HwSym => ({ group, name, value, desc });

export const HW: HwSym[] = [
  s('内存区', 'SCREEN', 0x8000, '位图画面，每字节两个像素（高 4 位在左），每行 64 字节'),
  s('内存区', 'TILES', 0xa000, '图案表：256 个 8×8 图案，每个 32 字节；精灵和图块共用'),
  s('内存区', 'MAP', 0xc000, '图块地图：32×32，每格一字节图案编号'),
  s('内存区', 'SPRITES', 0xc400, '精灵表：64 个精灵，每个 4 字节：X、Y、图案编号、属性'),
  s('内存区', 'PALETTE', 0xc500, '调色板：16 色，每色 3 字节 R、G、B'),
  s('内存区', 'MUSICDATA', 0xc700, '音乐数据：256 字节曲目信息 + 8 段乐谱'),
  s('内存区', 'RAM', 0xd000, '自由内存，.var 从这里开始分配；栈从 0xFFFF 往下长'),

  s('输入', 'PAD', 0xc600, '手柄当前状态，每一位对应一个键'),
  s('输入', 'PADNEW', 0xc601, '这一帧刚刚按下的键'),
  s('输入', 'KEY', 0xc602, '键盘上正按住的字符的 ASCII 码（字母为大写），没有则为 0'),
  s('输入', 'FRAMELO', 0xc603, '帧计数低字节，每帧加一'),
  s('输入', 'FRAMEHI', 0xc604, '帧计数高字节'),

  s('画面', 'VIDEO', 0xc605, '图层开关：1 位图 + 2 图块 + 4 精灵；开机时为 5'),
  s('画面', 'SCROLLX', 0xc606, '图块层水平滚动'),
  s('画面', 'SCROLLY', 0xc607, '图块层垂直滚动'),
  s('画面', 'LINE', 0xc608, '当前扫描线：0–127 可见，128–159 消隐'),

  s('中断', 'LINECMP', 0xc609, '扫描到这一行时触发行中断'),
  s('中断', 'IRQEN', 0xc60a, '中断开关：1 行中断 + 2 帧中断'),
  s('中断', 'IRQSRC', 0xc60b, '最近一次中断的来源：1 行中断，2 帧中断'),
  s('中断', 'IRQVEC', 0xc60c, '中断处理程序地址（两字节）'),

  s('绘图', 'GX', 0xc610, '绘图坐标 X'),
  s('绘图', 'GY', 0xc611, '绘图坐标 Y'),
  s('绘图', 'GW', 0xc612, '宽度；画线时为终点 X；画圆时为半径'),
  s('绘图', 'GH', 0xc613, '高度；画线时为终点 Y'),
  s('绘图', 'GCOL', 0xc614, '颜色 0–15'),
  s('绘图', 'GCMD', 0xc615, '写入命令编号即执行绘图'),
  s('绘图', 'GTILE', 0xc616, '盖印章命令使用的图案编号'),
  s('绘图', 'PUTC', 0xc617, '写入 ASCII 码即在 (GX,GY) 画一个 3×5 小字，GX 自动加 4；写 10 换行'),

  s('音效', 'CH0', 0xc620, '声道 0：方波。各寄存器见「声道偏移」'),
  s('音效', 'CH1', 0xc628, '声道 1：方波'),
  s('音效', 'CH2', 0xc630, '声道 2：三角波'),
  s('音效', 'CH3', 0xc638, '声道 3：噪声'),
  s('音效', 'SONG', 0xc640, '写 n 从头播放第 n 首曲子，写 0 停止；读出 0 表示没有在放'),

  s('存档', 'SAVERAM', 0xc680, '存档区，共 64 字节：和普通内存一样读写，关机后保留；从没存过则全是 0'),

  s('声道偏移', 'NOTE', 0, '写入音符编号（60 = 中央 C，每加 1 高半音）自动换算频率；0 静音'),
  s('声道偏移', 'VOL', 1, '音量 0–15'),
  s('声道偏移', 'DECAY', 2, '衰减：每隔这么多帧音量减一；0 为不衰减'),
  s('声道偏移', 'DUTY', 3, '方波占空比：0=12.5% 1=25% 2=50% 3=75%'),
  s('声道偏移', 'FREQ', 4, '频率（赫兹），两字节，低字节在前'),
  s('声道偏移', 'SLIDE', 6, '滑音：每帧给频率加上这个有符号数'),

  s('按键', 'BTN_UP', 1, '上'),
  s('按键', 'BTN_DOWN', 2, '下'),
  s('按键', 'BTN_LEFT', 4, '左'),
  s('按键', 'BTN_RIGHT', 8, '右'),
  s('按键', 'BTN_A', 16, 'A 键（键盘 Z）'),
  s('按键', 'BTN_B', 32, 'B 键（键盘 X）'),
  s('按键', 'BTN_START', 64, '开始键（回车）'),
  s('按键', 'BTN_SELECT', 128, '选择键（Shift）'),

  s('绘图命令', 'CMD_CLS', 1, '用 GCOL 清屏'),
  s('绘图命令', 'CMD_PIXEL', 2, '在 (GX,GY) 画点'),
  s('绘图命令', 'CMD_LINE', 3, '从 (GX,GY) 画线到 (GW,GH)'),
  s('绘图命令', 'CMD_BOX', 4, '画实心矩形'),
  s('绘图命令', 'CMD_FRAME', 5, '画空心矩形'),
  s('绘图命令', 'CMD_CIRCLE', 6, '画圆圈，GW 为半径'),
  s('绘图命令', 'CMD_DISC', 7, '画实心圆，GW 为半径'),
  s('绘图命令', 'CMD_STAMP', 8, '把 GTILE 图案盖到位图上，颜色 0 透明'),
  s('绘图命令', 'CMD_READ', 9, '读取 (GX,GY) 的颜色到 GCOL'),

  s('精灵属性', 'SPR_ON', 1, '显示这个精灵'),
  s('精灵属性', 'SPR_FLIPX', 2, '左右翻转'),
  s('精灵属性', 'SPR_FLIPY', 4, '上下翻转'),
  s('精灵属性', 'SPR_BACK', 8, '画在图块层后面'),
  s('精灵属性', 'SPR_BIG', 16, '16×16 大精灵，由 n、n+1、n+16、n+17 四个图案拼成'),
];

/** 没有原型，用 in 查询时不会撞上 constructor 之类的名字 */
export const HWV: Record<string, number> = Object.assign(Object.create(null), Object.fromEntries(HW.map((h) => [h.name, h.value])));
export const HW_BY_NAME = new Map(HW.map((h) => [h.name, h]));

/** 默认调色板「豆腐坊」 */
export const PALETTE_NAMES = ['墨黑', '豆腐白', '豆皮黄', '酱油棕', '辣椒红', '橘子橙', '蛋黄', '葱绿', '菜叶绿', '青瓷', '天蓝', '靛蓝', '紫薯', '桃粉', '石磨灰', '锅底灰'];
export const PALETTE_HEX = ['1a1416', 'f7f1e3', 'e8c77d', '6b3a22', 'd43d2f', 'ef7d3a', 'f7c531', '6fb43f', '2f6b3c', '4fc0b0', '4f9be0', '29407a', '7b4fa0', 'f09bb0', 'a39b90', '544c4a'];
export const DEFAULT_PALETTE = new Uint8Array(PALETTE_HEX.flatMap((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))));
