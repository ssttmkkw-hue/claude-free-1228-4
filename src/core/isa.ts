/**
 * TOFU-8 指令集定义表。
 * 汇编器、反汇编器、悬停说明、手册和测试全部由这张表驱动：改一处，处处生效。
 *
 * 编码规则：
 *   [操作码] [寄存器字节，若有寄存器] [8 位立即数/偏移，若有] [16 位数，低字节在前，若有]
 *   寄存器字节：第一个寄存器放高 4 位，第二个放低 4 位。
 */

/** 操作数的种类 */
export type OpKind =
  | 'R' // 8 位寄存器 R0–R7
  | 'P' // 16 位寄存器对 P0–P3
  | 'i8' // 8 位立即数
  | 'i16' // 16 位立即数 / 地址
  | 'mA' // [地址]
  | 'mP' // [P]
  | 'mPo' // [P+偏移]
  | 'mPi' // [P+]，访问后 P 自动加一
  | 'mAR'; // [地址+R]

export interface OpDef {
  code: number;
  mn: string;
  ops: OpKind[];
  cycles: number;
  size: number;
}

export interface MnInfo {
  /** 分类，用于手册分组 */
  group: string;
  /** 一句话标题 */
  title: string;
  /** 详细说明 */
  desc: string;
  /** 影响的标志位 */
  flags: string;
  example: string;
}

const hasReg = (k: OpKind) => k === 'R' || k === 'P' || k === 'mP' || k === 'mPo' || k === 'mPi' || k === 'mAR';
const immBytes = (k: OpKind) => (k === 'i8' || k === 'mPo' ? 1 : k === 'i16' || k === 'mA' || k === 'mAR' ? 2 : 0);

export const OPS: (OpDef | undefined)[] = new Array(256).fill(undefined);
export const BY_MN = new Map<string, OpDef[]>();

function def(code: number, mn: string, ops: string, cycles: number) {
  const list = (ops ? ops.split(' ') : []) as OpKind[];
  const size = 1 + (list.some(hasReg) ? 1 : 0) + list.reduce((n, k) => n + immBytes(k), 0);
  const d: OpDef = { code, mn, ops: list, cycles, size };
  if (OPS[code]) throw new Error(`操作码冲突 ${code.toString(16)}`);
  OPS[code] = d;
  const arr = BY_MN.get(mn);
  if (arr) arr.push(d);
  else BY_MN.set(mn, [d]);
}

// —— 系统 ——（0x00 特意设为 HLT：程序跑飞到空白内存会立刻停下，而不是一路滑行）
def(0x00, 'HLT', '', 1);
def(0x01, 'NOP', '', 1);
def(0x02, 'WAIT', '', 1);
def(0x03, 'BRK', '', 1);
def(0x04, 'EI', '', 1);
def(0x05, 'DI', '', 1);
def(0x06, 'RTI', '', 6);
def(0x07, 'RND', 'R', 2);
// —— 传送 ——
def(0x10, 'MOV', 'R R', 2);
def(0x11, 'MOV', 'R i8', 2);
def(0x12, 'MOV', 'P i16', 3);
def(0x13, 'MOV', 'P P', 2);
def(0x14, 'SWAP', 'R R', 3);
def(0x15, 'PUSH', 'R', 3);
def(0x16, 'PUSH', 'P', 4);
def(0x17, 'POP', 'R', 3);
def(0x18, 'POP', 'P', 4);
def(0x20, 'LD', 'R mA', 4);
def(0x21, 'LD', 'R mP', 3);
def(0x22, 'LD', 'R mPo', 4);
def(0x23, 'LD', 'R mPi', 3);
def(0x24, 'LD', 'R mAR', 5);
def(0x25, 'LD', 'P mA', 6);
def(0x26, 'LD', 'P mP', 5);
def(0x28, 'ST', 'mA R', 4);
def(0x29, 'ST', 'mP R', 3);
def(0x2a, 'ST', 'mPo R', 4);
def(0x2b, 'ST', 'mPi R', 3);
def(0x2c, 'ST', 'mAR R', 5);
def(0x2d, 'ST', 'mA P', 6);
def(0x2e, 'ST', 'mP P', 5);
// —— 算术与逻辑：0x30 起，每条占「寄存器版 / 立即数版」两格 ——
['ADD', 'ADC', 'SUB', 'SBC', 'CMP', 'AND', 'OR', 'XOR', 'TST'].forEach((mn, i) => {
  def(0x30 + i * 2, mn, 'R R', 2);
  def(0x31 + i * 2, mn, 'R i8', 2);
});
def(0x50, 'ADD', 'P i16', 3);
def(0x51, 'ADD', 'P P', 3);
def(0x52, 'ADD', 'P R', 3);
def(0x53, 'SUB', 'P i16', 3);
def(0x54, 'SUB', 'P P', 3);
def(0x55, 'CMP', 'P i16', 3);
def(0x56, 'CMP', 'P P', 3);
def(0x60, 'INC', 'R', 2);
def(0x61, 'INC', 'P', 2);
def(0x62, 'DEC', 'R', 2);
def(0x63, 'DEC', 'P', 2);
def(0x64, 'NEG', 'R', 2);
def(0x65, 'NOT', 'R', 2);
def(0x66, 'MUL', 'R R', 6);
def(0x67, 'MULH', 'R R', 6);
def(0x68, 'DIV', 'R R', 12);
def(0x69, 'MOD', 'R R', 12);
// —— 移位 ——
['SHL', 'SHR', 'SAR', 'ROL', 'ROR'].forEach((mn, i) => {
  def(0x70 + i * 2, mn, 'R i8', 2);
  def(0x71 + i * 2, mn, 'R R', 3);
});
// —— 跳转 ——
def(0x80, 'JMP', 'i16', 3);
def(0x81, 'JMP', 'P', 2);
def(0x82, 'JZ', 'i16', 3);
def(0x83, 'JNZ', 'i16', 3);
def(0x84, 'JC', 'i16', 3);
def(0x85, 'JNC', 'i16', 3);
def(0x86, 'JN', 'i16', 3);
def(0x87, 'JP', 'i16', 3);
def(0x88, 'DJNZ', 'R i16', 4);
def(0x89, 'CALL', 'i16', 5);
def(0x8a, 'CALL', 'P', 5);
def(0x8b, 'RET', '', 5);

/** 别名：含义更直观的写法，汇编成同一条指令 */
export const ALIASES: Record<string, string> = { JE: 'JZ', JNE: 'JNZ', JB: 'JC', JAE: 'JNC' };

const S = '系统', M = '传送', A = '算术', L = '逻辑与移位', J = '跳转';
const info = (group: string, title: string, desc: string, flags: string, example: string): MnInfo => ({ group, title, desc, flags, example });

export const MN_INFO: Record<string, MnInfo> = {
  HLT: info(S, '停机', 'CPU 停止执行，直到重启。画面和声音保持原样。', '—', 'HLT'),
  NOP: info(S, '空操作', '什么也不做，消耗 1 个周期。', '—', 'NOP'),
  WAIT: info(S, '等待下一帧', '让 CPU 休息到下一帧开始（每秒 60 次）。主循环里放一条，程序速度就稳定了。', '—', 'WAIT'),
  BRK: info(S, '断点', '让调试器在这里暂停，相当于写在代码里的断点。', '—', 'BRK'),
  EI: info(S, '允许中断', '打开中断总开关。还需设置 IRQEN 和 IRQVEC。', 'I=1', 'EI'),
  DI: info(S, '禁止中断', '关闭中断总开关。', 'I=0', 'DI'),
  RTI: info(S, '中断返回', '从中断处理程序返回，恢复标志位和 PC。', '全部恢复', 'RTI'),
  RND: info(S, '随机数', '把一个 0–255 的伪随机数放进寄存器。每次开机的序列相同，因此运行可以精确复现。', '—', 'RND R0'),
  MOV: info(M, '传送', '把右边的值复制到左边。寄存器之间，或把立即数放进寄存器。不访问内存。', '—', 'MOV R0, 5'),
  LD: info(M, '从内存读取', '把方括号里地址处的内容读进寄存器。[P0+] 表示读完后 P0 自动加一。', '—', 'LD R0, [PAD]'),
  ST: info(M, '写入内存', '把寄存器的值写到方括号里的地址。注意目标在左边。', '—', 'ST [0x8000], R0'),
  PUSH: info(M, '压栈', '把寄存器存到栈顶，稍后用 POP 取回。', '—', 'PUSH R0'),
  POP: info(M, '出栈', '从栈顶取回最近一次 PUSH 的值。', '—', 'POP R0'),
  SWAP: info(M, '交换', '交换两个寄存器的值。', '—', 'SWAP R0, R1'),
  ADD: info(A, '加法', '左 = 左 + 右。8 位结果超过 255 会绕回，并置进位 C。', 'Z N C', 'ADD R0, 1'),
  ADC: info(A, '带进位加法', '左 = 左 + 右 + C。用来拼接多字节加法。', 'Z N C', 'ADC R1, 0'),
  SUB: info(A, '减法', '左 = 左 − 右。不够减时绕回，并置 C（借位）。', 'Z N C', 'SUB R0, 1'),
  SBC: info(A, '带借位减法', '左 = 左 − 右 − C。', 'Z N C', 'SBC R1, 0'),
  CMP: info(A, '比较', '计算 左 − 右 但不保存结果，只更新标志：相等则 Z=1；左 < 右（无符号）则 C=1。', 'Z N C', 'CMP R0, 128'),
  INC: info(A, '加一', '寄存器加一。不影响进位 C。', 'Z N', 'INC R0'),
  DEC: info(A, '减一', '寄存器减一。不影响进位 C。', 'Z N', 'DEC R0'),
  NEG: info(A, '取负', '变成相反数（补码）：1 变成 255，也就是 −1。', 'Z N', 'NEG R0'),
  MUL: info(A, '乘法（低位）', '左 = 左 × 右 的低 8 位；乘积超过 255 时 C=1。', 'Z N C', 'MUL R0, R1'),
  MULH: info(A, '乘法（高位）', '左 = 左 × 右 的高 8 位，即 左×右÷256。适合做小数和缩放。', 'Z N', 'MULH R0, R1'),
  DIV: info(A, '除法', '左 = 左 ÷ 右（取整）。除以 0 得 255 且 C=1。', 'Z N C', 'DIV R0, R1'),
  MOD: info(A, '取余', '左 = 左 ÷ 右 的余数。除以 0 时左边不变且 C=1。', 'Z N C', 'MOD R0, R1'),
  AND: info(L, '按位与', '两边都是 1 的位才留下，常用来「只看某几位」。', 'Z N', 'AND R0, 0x0F'),
  OR: info(L, '按位或', '任一边是 1 就为 1，常用来「点亮某几位」。', 'Z N', 'OR R0, 0x80'),
  XOR: info(L, '按位异或', '两边不同则为 1，常用来「翻转某几位」。', 'Z N', 'XOR R0, 1'),
  NOT: info(L, '按位取反', '所有位翻转。', 'Z N', 'NOT R0'),
  TST: info(L, '测试位', '计算按位与但不保存，只更新标志。常用于检查按键。', 'Z N', 'TST R0, BTN_LEFT'),
  SHL: info(L, '左移', '各位向左移 n 位，右边补 0。左移 1 位等于乘 2。', 'Z N C', 'SHL R0, 1'),
  SHR: info(L, '右移', '各位向右移 n 位，左边补 0。右移 1 位等于除以 2。', 'Z N C', 'SHR R0, 4'),
  SAR: info(L, '算术右移', '右移但保留最高位，适合有符号数除以 2。', 'Z N C', 'SAR R0, 1'),
  ROL: info(L, '循环左移', '左边移出的位从右边补回来。', 'Z N C', 'ROL R0, 1'),
  ROR: info(L, '循环右移', '右边移出的位从左边补回来。', 'Z N C', 'ROR R0, 1'),
  JMP: info(J, '无条件跳转', '直接跳到目标标签继续执行。', '—', 'JMP 主循环'),
  JZ: info(J, '为零则跳', '上次结果为 0（Z=1）时跳转；用在 CMP 后就是「相等则跳」。别名 JE。', '—', 'JZ 完成'),
  JNZ: info(J, '非零则跳', 'Z=0 时跳转；用在 CMP 后就是「不等则跳」。别名 JNE。', '—', 'JNZ 循环'),
  JC: info(J, '进位则跳', 'C=1 时跳转；用在 CMP 后就是「小于则跳」。别名 JB。', '—', 'JC 太小'),
  JNC: info(J, '无进位则跳', 'C=0 时跳转；用在 CMP 后就是「大于等于则跳」。别名 JAE。', '—', 'JNC 够大'),
  JN: info(J, '为负则跳', '结果最高位为 1（N=1）时跳转。', '—', 'JN 负数'),
  JP: info(J, '非负则跳', '结果最高位为 0（N=0）时跳转。', '—', 'JP 正数'),
  DJNZ: info(J, '减一非零则跳', '寄存器减一，结果不为 0 就跳转。写循环最省事的指令；不影响标志位。', '—', 'DJNZ R2, 循环'),
  CALL: info(J, '调用子程序', '把返回地址压栈，然后跳到目标。用 RET 返回。', '—', 'CALL 画方块'),
  RET: info(J, '返回', '回到最近一次 CALL 的下一条指令。', '—', 'RET'),
};

export const MNEMONICS = [...BY_MN.keys()];

/** 操作数写法的中文示意 */
export const KIND_TEXT: Record<OpKind, string> = {
  R: 'R', P: 'P', i8: '数值8', i16: '数值16', mA: '[地址]', mP: '[P]', mPo: '[P+偏移]', mPi: '[P+]', mAR: '[地址+R]',
};
export const formText = (d: OpDef) => (d.mn + ' ' + d.ops.map((k) => KIND_TEXT[k]).join(', ')).trim();
