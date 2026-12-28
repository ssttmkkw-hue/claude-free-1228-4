import { shooterCart } from './shooter';
import { newCart, paintTiles, type Cart } from '../core/cart';

import { demoCart, jumpCart, rasterCart, brickCart, fireCart } from './demos';

export interface Example {
  id: string;
  title: string;
  blurb: string;
  cart: Cart;
}

const TOFU = [
  '.111111.', '11111112', '1f11f112', '1f11f112', '11111112', '1d111d12', '.111112.', '.3...3..',
];
const TOFU2 = [
  '........', '.111111.', '11111112', '1f11f112', '1f11f112', '1d111d12', '.111112.', '..3.3...',
];
const GRASS = ['77777777', '78778777', '88888888', '38833883', '33333333', '3333e333', '33333333', '3e333333'];
const DIRT = ['33333333', '33e33333', '33333333', '333333e3', '33333333', '3e333333', '33333333', '33333e33'];
const FLOWER = ['........', '...44...', '..4664..', '...44...', '....7...', '..7.7...', '...77...', '....7...'];

const pixel = `; ═══════════════════════════════════════
;  示例 1：点亮像素
;  学会三种在屏幕上留下痕迹的方法
; ═══════════════════════════════════════
; 分号后面是注释，机器会忽略它们。

; —— 方法一：直接写显存 ——
; 屏幕是一大块内存，从 SCREEN（0x8000）开始。
; 每个字节装两个像素：高 4 位是左边的点，低 4 位是右边的点。
; 每行 128 个像素，也就是 64 字节，因此
;   地址 = SCREEN + 行号*64 + 列号/2

    MOV R0, 0x46                 ; 4 = 辣椒红，6 = 蛋黄
    ST  [SCREEN + 20*64 + 32], R0 ; 第 20 行，第 64 列

; —— 方法二：请绘图芯片帮忙 ——
; 先把坐标和颜色写进寄存器，最后写入命令编号。

    MOV R0, 64
    ST  [GX], R0        ; X 坐标
    MOV R0, 40
    ST  [GY], R0        ; Y 坐标
    MOV R0, 12
    ST  [GW], R0        ; 半径
    MOV R0, 7
    ST  [GCOL], R0      ; 7 = 葱绿
    MOV R0, CMD_CIRCLE
    ST  [GCMD], R0      ; 写下命令的瞬间，圆就画好了

; —— 方法三：用循环画出全部 16 种颜色 ——

    MOV R1, 0           ; R1 = 当前颜色
    MOV R0, 70
    ST  [GY], R0
    MOV R0, 8
    ST  [GW], R0        ; 每个色块宽 8
    MOV R0, 12
    ST  [GH], R0        ; 高 12
色块:
    MOV R0, R1
    SHL R0, 3           ; 颜色 × 8 = X 坐标
    ST  [GX], R0
    ST  [GCOL], R1
    MOV R0, CMD_BOX
    ST  [GCMD], R0
    INC R1
    CMP R1, 16          ; 画满 16 块了吗？
    JNZ 色块            ; 没有就继续

; —— 最后写一行字 ——
; 往 PUTC 逐个写入字符，绘图芯片会自动向右移动光标。

    MOV R0, 36
    ST  [GX], R0
    MOV R0, 100
    ST  [GY], R0
    MOV R0, 1
    ST  [GCOL], R0
    MOV P1, 问候        ; P1 指向字符串开头
打字:
    LD  R0, [P1+]       ; 取一个字符，然后 P1 自动加一
    TST R0, 0xFF        ; 是 0 吗？
    JZ  结束
    ST  [PUTC], R0
    JMP 打字

结束:
    HLT                 ; 停机，画面会一直留着

.data                   ; 下面是数据，不是指令
问候:
    .byte "HELLO, TOFU-8!", 0
`;

const palette = `; ═══════════════════════════════════════
;  示例 2：调色板动画
;  画面只画一次，之后只改 45 个字节就让整屏流动
; ═══════════════════════════════════════
; 老式主机没有能力每帧重画整个屏幕，
; 但「修改颜色的定义」几乎不花时间：所有用到
; 这种颜色的像素会同时改变。这叫调色板循环。

.var 行平方, 2          ; 中心到当前行的距离的平方
.var 暂存, 3            ; 循环颜色时暂存一个颜色

    ; 先把彩虹色装进调色板的 1–15 号
    MOV P0, 彩虹
    MOV P1, PALETTE + 3
    MOV R7, 45
装色:
    LD  R6, [P0+]
    ST  [P1+], R6
    DJNZ R7, 装色

; —— 画同心圆环：颜色 = (距离² ÷ 128) 除以 15 的余数 + 1 ——
    MOV P3, SCREEN      ; P3 = 当前写入位置
    MOV R1, 0           ; R1 = 行
每行:
    MOV R0, R1
    CALL 平方           ; P1 = (R0-64)²
    ST  [行平方], P1
    MOV R0, 0           ; R0 = 列
每列:
    CALL 算颜色         ; 左边的像素
    SHL R3, 4           ; 移到高 4 位
    PUSH R3
    INC R0
    CALL 算颜色         ; 右边的像素
    POP R4
    OR  R3, R4          ; 两个像素拼成一个字节
    ST  [P3+], R3
    INC R0
    CMP R0, 128
    JNZ 每列
    INC R1
    CMP R1, 128
    JNZ 每行

; —— 主循环：每 3 帧把颜色整体挪一格 ——
主循环:
    WAIT
    WAIT
    WAIT
    LD  R0, [PALETTE+3] ; 先记住 1 号颜色
    ST  [暂存], R0
    LD  R0, [PALETTE+4]
    ST  [暂存+1], R0
    LD  R0, [PALETTE+5]
    ST  [暂存+2], R0
    MOV P1, PALETTE + 3
    MOV R7, 42
挪动:
    LD  R0, [P1+3]      ; 后一个颜色……
    ST  [P1+], R0       ; ……搬到前一个的位置
    DJNZ R7, 挪动
    LD  R0, [暂存]      ; 1 号颜色绕到最后
    ST  [P1+], R0
    LD  R0, [暂存+1]
    ST  [P1+], R0
    LD  R0, [暂存+2]
    ST  [P1+], R0
    JMP 主循环

; 输入 R0，输出 P1 = (R0-64)²。乘积有 16 位，所以分两次算。
平方:
    MOV R2, R0
    SUB R2, 64
    JP  .正数
    NEG R2
.正数:
    MOV R3, R2
    MULH R3, R3         ; 高 8 位
    MUL R2, R2          ; 低 8 位
    RET

; 输入列 R0，输出颜色 R3
算颜色:
    CALL 平方
    LD  P2, [行平方]
    ADD P1, P2          ; 距离² = dx² + dy²
    SHL R3, 1           ; 16 位数右移 7 位的小技巧：
    SHR R2, 7           ; 高字节左移 1 位，补上低字节的最高位
    OR  R3, R2
    MOV R4, 15
    MOD R3, R4
    INC R3
    RET

.data
彩虹:                   ; 每行一个颜色：红、绿、蓝
    .byte 232, 64, 64
    .byte 240,104, 56
    .byte 246,148, 56
    .byte 250,190, 70
    .byte 240,222,104
    .byte 190,216, 96
    .byte 124,196, 96
    .byte  72,176,120
    .byte  56,168,160
    .byte  60,150,196
    .byte  72,120,210
    .byte  96, 92,200
    .byte 134, 78,186
    .byte 178, 72,160
    .byte 214, 66,116
`;

const sprite = `; ═══════════════════════════════════════
;  示例 3：移动精灵
;  方向键移动小豆腐，按住 Z 键加速
; ═══════════════════════════════════════
; 精灵是「漂浮」在背景上的小图片：移动它只需改坐标，
; 不必擦掉重画。图案请到「精灵」页查看和修改，
; 程序运行时修改也会立刻生效。

; 图案编号
豆腐站 = 1
豆腐走 = 2
草 = 3
土 = 4
花 = 5

.var 方向               ; 0 朝右，SPR_FLIPX 朝左

    ; 三个图层全部打开：位图 + 图块 + 精灵
    MOV R0, 7
    ST  [VIDEO], R0

    ; 天空涂成蓝色
    MOV R0, 10
    ST  [GCOL], R0
    MOV R0, CMD_CLS
    ST  [GCMD], R0

    ; 铺地面：地图每行 32 格，屏幕能看到 16 格
    MOV P1, MAP + 13*32
    MOV R0, 草
    CALL 铺一行
    MOV R0, 土
    CALL 铺一行
    CALL 铺一行
    MOV R0, 花
    ST  [MAP + 12*32 + 3], R0
    ST  [MAP + 12*32 + 10], R0
    ST  [MAP + 12*32 + 13], R0

    MOV R1, 60          ; R1 = X
    MOV R2, 96          ; R2 = Y（站在草地上）

主循环:
    WAIT                ; 每秒 60 次
    LD  R0, [PAD]       ; 读手柄
    MOV R3, 1           ; 速度 1
    TST R0, BTN_A
    JZ  .不加速
    MOV R3, 2
.不加速:
    TST R0, BTN_LEFT
    JZ  .不左
    SUB R1, R3
    JNC .没出左边       ; 没有借位 = 还没越过 0
    MOV R1, 0
.没出左边:
    MOV R4, SPR_FLIPX
    ST  [方向], R4
.不左:
    TST R0, BTN_RIGHT
    JZ  .不右
    ADD R1, R3
    CMP R1, 120         ; 屏幕宽 128 减去精灵宽 8
    JC  .没出右边
    MOV R1, 120
.没出右边:
    MOV R4, 0
    ST  [方向], R4
.不右:
    TST R0, BTN_UP
    JZ  .不上
    SUB R2, R3
    JNC .不上
    MOV R2, 0
.不上:
    TST R0, BTN_DOWN
    JZ  .不下
    ADD R2, R3
    CMP R2, 96
    JC  .不下
    MOV R2, 96
.不下:

    ; 走路动画：按着方向键时，每 8 帧换一张图
    MOV R5, 豆腐站
    TST R0, BTN_LEFT | BTN_RIGHT | BTN_UP | BTN_DOWN
    JZ  .站着
    LD  R6, [FRAMELO]
    TST R6, 8
    JZ  .站着
    MOV R5, 豆腐走
.站着:

    ; 把 0 号精灵的四个字节写进精灵表
    ST  [SPRITES+0], R1 ; X
    ST  [SPRITES+1], R2 ; Y
    ST  [SPRITES+2], R5 ; 图案编号
    LD  R4, [方向]
    OR  R4, SPR_ON      ; 属性 = 朝向 + 显示
    ST  [SPRITES+3], R4
    JMP 主循环

; 从 P1 开始写 32 格图案 R0
铺一行:
    MOV R7, 32
.一格:
    ST  [P1+], R0
    DJNZ R7, .一格
    RET
`;

const stars = `; ═══════════════════════════════════════
;  示例 4：星空
;  48 颗星星，三种速度，近的亮、远的暗
; ═══════════════════════════════════════
; 用三个并排的数组记录星星：第 n 颗星的数据
; 在每个数组的第 n 个位置，用 [数组+R7] 访问。

星数 = 48

.var 星X, 星数
.var 星Y, 星数
.var 星速, 星数

    ; —— 随机撒星星 ——
    MOV R7, 0
撒星:
    RND R0
    AND R0, 127         ; 限制到 0–127
    ST  [星X+R7], R0
    RND R0
    AND R0, 127
    ST  [星Y+R7], R0
    MOV R0, R7
    MOV R1, 3
    MOD R0, R1          ; 编号除以 3 的余数：0、1、2
    INC R0              ; 速度：1、2、3
    ST  [星速+R7], R0
    INC R7
    CMP R7, 星数
    JNZ 撒星

主循环:
    WAIT
    MOV R7, 0
每颗星:
    ; 1. 用黑色擦掉旧位置
    LD  R1, [星X+R7]
    LD  R2, [星Y+R7]
    MOV R3, 0
    CALL 画点

    ; 2. 向左移动；越过左边缘就从右边随机高度冒出来
    LD  R4, [星速+R7]
    SUB R1, R4
    JNC .还在屏幕里
    MOV R1, 127
    RND R2
    AND R2, 127
    ST  [星Y+R7], R2
.还在屏幕里:
    ST  [星X+R7], R1

    ; 3. 按速度查颜色，画在新位置
    LD  R3, [颜色表+R4]
    CALL 画点

    INC R7
    CMP R7, 星数
    JNZ 每颗星

    CALL 画月亮
    JMP 主循环

; 在 (R1,R2) 画颜色 R3 的点
画点:
    ST  [GX], R1
    ST  [GY], R2
    ST  [GCOL], R3
    MOV R0, CMD_PIXEL
    ST  [GCMD], R0
    RET

; 两个圆叠出一弯月牙：先画亮的，再用黑色盖掉一部分
画月亮:
    MOV R1, 96
    MOV R2, 30
    MOV R3, 6
    CALL .圆
    MOV R1, 101
    MOV R2, 26
    MOV R3, 0
.圆:                    ; 第二次不用 CALL，直接「掉进来」执行
    ST  [GX], R1
    ST  [GY], R2
    ST  [GCOL], R3
    MOV R0, 12
    ST  [GW], R0
    MOV R0, CMD_DISC
    ST  [GCMD], R0
    RET

.data
颜色表:                 ; 速度 0（不用）、1、2、3
    .byte 0, 15, 14, 1
`;

const piano = `; ═══════════════════════════════════════
;  示例 5：音效键盘
;  键盘 A S D F G H J K 弹白键，W E T Y U 弹黑键
;  按 1–4 切换音色：方波、细方波、三角波、噪声
; ═══════════════════════════════════════
; （请先点一下屏幕，再按键盘）

键数 = 13

.var 上次按键
.var 声道               ; 0、8、16、24：相对 CH0 的偏移

    MOV R0, 11
    ST  [GCOL], R0
    MOV R0, CMD_CLS
    ST  [GCMD], R0
    CALL 画键盘
    MOV P2, 标题
    MOV R1, 22
    MOV R2, 20
    CALL 写字

    ; 两个方波用不同的占空比，听起来一个厚一个薄
    MOV R0, 2
    ST  [CH0+DUTY], R0
    MOV R0, 0
    ST  [CH1+DUTY], R0

主循环:
    WAIT
    LD  R0, [KEY]       ; 当前按住的字符，0 表示没有
    LD  R1, [上次按键]
    CMP R0, R1
    JZ  主循环          ; 和上一帧一样，什么都不用做
    ST  [上次按键], R0
    CALL 清指示灯

    ; 数字键 1–4：换声道
    CMP R0, '1'
    JC  主循环
    CMP R0, '5'
    JNC .找琴键
    SUB R0, '1'
    SHL R0, 3           ; 每个声道占 8 个寄存器
    ST  [声道], R0
    JMP 主循环

    ; 在表里寻找这个键
.找琴键:
    MOV P3, 琴键表      ; P3 就是 R6 和 R7，循环计数要避开它们
    MOV R5, 键数
.比较:
    LD  R1, [P3]        ; 表的第 0 列：字符
    CMP R1, R0
    JZ  .找到
    ADD P3, 4           ; 每行 4 字节
    DJNZ R5, .比较
    JMP 主循环

.找到:
    ; 发声：VOL 和 DECAY 决定强弱，写 NOTE 开始
    LD  R4, [声道]
    MOV R5, 15
    ST  [CH0+VOL+R4], R5
    MOV R5, 4           ; 每 4 帧音量减一，约 1 秒消失
    ST  [CH0+DECAY+R4], R5
    LD  R5, [P3+1]      ; 第 1 列：音符编号
    ST  [CH0+NOTE+R4], R5

    ; 在对应的琴键上亮一盏灯
    LD  R1, [P3+2]      ; 第 2 列：灯的 X
    LD  R2, [P3+3]      ; 第 3 列：灯的 Y
    MOV R3, 4
    CALL 画灯
    JMP 主循环

; 所有灯恢复成琴键本来的颜色
清指示灯:
    PUSH R0
    MOV P3, 琴键表
    MOV R5, 键数
.下一盏:
    LD  R1, [P3+2]
    LD  R2, [P3+3]
    MOV R3, 1           ; 白键
    CMP R2, 80
    JNC .白
    MOV R3, 0           ; 黑键
.白:
    CALL 画灯
    ADD P3, 4
    DJNZ R5, .下一盏
    POP R0
    RET

画灯:
    ST  [GX], R1
    ST  [GY], R2
    ST  [GCOL], R3
    MOV R4, 2
    ST  [GW], R4
    MOV R4, CMD_DISC
    ST  [GCMD], R4
    RET

画键盘:
    MOV R4, 8           ; 8 个白键
    MOV R1, 8
.白键:
    MOV R2, 50
    MOV R3, 1
    MOV P3, 50*256 + 13 ; R7 = 高 50，R6 = 宽 13
    CALL 方块
    ADD R1, 14
    DJNZ R4, .白键
    MOV R4, 0
.黑键:
    LD  R1, [黑键位置+R4]
    MOV R2, 50
    MOV R3, 0
    MOV P3, 30*256 + 9
    CALL 方块
    INC R4
    CMP R4, 5
    JNZ .黑键
    RET

方块:
    ST  [GX], R1
    ST  [GY], R2
    ST  [GCOL], R3
    ST  [GW], R6
    ST  [GH], R7
    MOV R0, CMD_BOX
    ST  [GCMD], R0
    RET

写字:                   ; 在 (R1,R2) 写出 P2 指向的字符串
    ST  [GX], R1
    ST  [GY], R2
    MOV R0, 6
    ST  [GCOL], R0
.字:
    LD  R0, [P2+]
    TST R0, 0xFF
    JZ  .完
    ST  [PUTC], R0
    JMP .字
.完:
    RET

.data
标题:
    .byte "ASDFGHJK / 1-4 TONE", 0
黑键位置:
    .byte 17, 31, 59, 73, 87

琴键表:                 ; 字符、音符、灯X、灯Y
    .byte 'A', 60,  14, 92
    .byte 'W', 61,  21, 72
    .byte 'S', 62,  28, 92
    .byte 'E', 63,  35, 72
    .byte 'D', 64,  42, 92
    .byte 'F', 65,  56, 92
    .byte 'T', 66,  63, 72
    .byte 'G', 67,  70, 92
    .byte 'Y', 68,  77, 72
    .byte 'H', 69,  84, 92
    .byte 'U', 70,  91, 72
    .byte 'J', 71,  98, 92
    .byte 'K', 72, 112, 92
`;

const snake = `// ═══════════════════════════════════════
//  示例：贪吃蛇（豆语）
//  方向键转弯，吃豆子长大；按 Z 重新开始
//  最高分存在存档区，关掉网页也还在
// ═══════════════════════════════════════
// 场地是 16×15 个格子，每格 8×8 像素，最上面一行显示分数。

常量 地板 = 0, 蛇色 = 7, 头色 = 6, 豆色 = 4

// 蛇身坐标放在两个「环形」数组里。
// 下标是 0–255 的字节，加到 256 会自动绕回 0，正好形成一个环。
数组 蛇X[256], 蛇Y[256]
变量 头, 尾                // 蛇头和蛇尾在数组中的位置
变量 方向, 新方向          // 用手柄的键值表示：上 下 左 右
变量 豆X, 豆Y
变量 分数, 间隔, 计时

函数 画格(gx, gy, c) {
  方块(gx * 8, gy * 8, 7, 7, c)
}

// 直接看屏幕上的颜色，就知道那一格有什么
函数 看格(gx, gy) {
  返回 取点(gx * 8 + 3, gy * 8 + 3)
}

函数 放豆子() {
  循环 {
    豆X = 随机(16)
    豆Y = 随机(15) + 1
    如果 看格(豆X, 豆Y) == 地板 { 跳出 }
  }
  画格(豆X, 豆Y, 豆色)
}

函数 显示分数() {
  方块(0, 0, 128, 7, 11)
  写字(2, 1, "SCORE", 14)
  写数(26, 1, 分数, 1)
  写字(94, 1, "BEST", 14)
  写数(114, 1, 读档(0), 1)
}

函数 开局() {
  清屏(地板)
  头 = 2
  尾 = 0
  从 i = 0 到 2 {
    蛇X[i] = 5 + i
    蛇Y[i] = 8
    画格(5 + i, 8, 蛇色)
  }
  方向 = 右
  新方向 = 右
  分数 = 0
  间隔 = 10
  计时 = 0
  显示分数()
  放豆子()
}

函数 读方向() {
  // 不允许直接掉头，否则会咬到自己的脖子
  如果 刚按(上) 且 方向 != 下 { 新方向 = 上 }
  如果 刚按(下) 且 方向 != 上 { 新方向 = 下 }
  如果 刚按(左) 且 方向 != 右 { 新方向 = 左 }
  如果 刚按(右) 且 方向 != 左 { 新方向 = 右 }
}

函数 结束() {
  如果 分数 > 读档(0) {
    存档(0, 分数)
    显示分数()
  }
  音符(3, 45, 15, 3)
  方块(24, 50, 80, 26, 3)
  方框(24, 50, 80, 26, 1)
  写字(46, 56, "GAME OVER", 1)
  写字(38, 65, "PRESS Z KEY", 6)
  循环 {
    等待
    如果 刚按(A键) 或 刚按(开始键) { 返回 }
  }
}

// 走一格；撞死返回 0
函数 前进() {
  变量 nx = 蛇X[头], ny = 蛇Y[头], 遇到
  画格(nx, ny, 蛇色)          // 旧的头变成身体
  方向 = 新方向
  如果 方向 == 左 { nx -= 1 }
  如果 方向 == 右 { nx += 1 }
  如果 方向 == 上 { ny -= 1 }
  如果 方向 == 下 { ny += 1 }

  // 0 − 1 会绕回 255，所以一次比较就能查出两边越界
  如果 nx > 15 或 ny > 15 或 ny == 0 { 返回 0 }

  遇到 = 看格(nx, ny)
  如果 遇到 == 豆色 {
    分数 += 1
    显示分数()
    音符(0, 72 + 分数 % 12, 12, 2)
    如果 分数 % 5 == 0 且 间隔 > 3 { 间隔 -= 1 }
  } 否则 {
    // 没吃到：尾巴缩一格，长度不变
    画格(蛇X[尾], 蛇Y[尾], 地板)
    尾 += 1
    遇到 = 看格(nx, ny)       // 尾巴刚让开的格子可以走
    如果 遇到 == 蛇色 { 返回 0 }
  }

  头 += 1
  蛇X[头] = nx
  蛇Y[头] = ny
  画格(nx, ny, 头色)
  如果 nx == 豆X 且 ny == 豆Y { 放豆子() }
  返回 1
}

循环 {
  开局()
  循环 {
    等待
    读方向()
    计时 += 1
    如果 计时 >= 间隔 {
      计时 = 0
      如果 非 前进() { 跳出 }
    }
  }
  结束()
}
`;

const ex = (id: string, title: string, blurb: string, source: string, extra: Partial<Cart> = {}): Example => ({ id, title, blurb, cart: newCart({ name: title, author: '豆腐坊', source, ...extra }) });

export const EXAMPLES: Example[] = [
  ex('pixel', '点亮像素', '三种在屏幕上画东西的方法', pixel),
  ex('palette', '调色板动画', '只改 45 个字节，整屏流动起来', palette),
  ex('sprite', '移动精灵', '用方向键遛一块小豆腐', sprite, { tiles: paintTiles({ 1: TOFU, 2: TOFU2, 3: GRASS, 4: DIRT, 5: FLOWER }) }),
  ex('stars', '星空', '48 颗星星的视差滚动', stars),
  ex('piano', '音效键盘', '把电脑键盘变成四音色小钢琴', piano),
  ex('snake', '贪吃蛇', '一百行出头的完整游戏，会记住最高分', snake, { lang: 'dou' }),
  { id: 'jump', title: '跳跳豆腐', blurb: '带关卡和配乐的平台跳跃游戏', cart: demoCart('跳跳豆腐', jumpCart) },
  { id: 'brick', title: '砸豆腐', blurb: '打砖块：用大变量做平滑弹道，分数能过千', cart: demoCart('砸豆腐', brickCart) },
  { id: 'shooter', title: '打辣椒', blurb: '射击游戏：碰撞检测、倒计时和两首曲子', cart: demoCart('打辣椒', shooterCart) },
  { id: 'fire', title: '烟花', blurb: '96 颗火星各走各的弧线：大数组的用法', cart: demoCart('烟花', fireCart) },
  { id: 'raster', title: '光栅演示', blurb: '扫描线中断：铜条与扭动大字', cart: demoCart('光栅演示', rasterCart) },
];
