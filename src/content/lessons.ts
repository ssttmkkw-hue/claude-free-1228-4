import { newCart, type Cart } from '../core/cart';

export interface Lesson {
  id: string;
  title: string;
  /** 简易 Markdown */
  text: string;
  cart: Cart;
}

const L = (title: string, text: string, source: string): Lesson => ({ id: '', title, text, cart: newCart({ name: '教程：' + title, author: '豆腐坊', source: source.trim() + '\n' }) });

const list: Lesson[] = [
  L('点亮第一个像素', `
计算机最底层的工作只有一件事：**把数字搬来搬去**。屏幕上的颜色也是数字，存放在内存里。把数字写到正确的位置，屏幕就亮了。

TOFU-8 的屏幕是 128×128 个点，画面从内存地址 \`0x8000\` 开始，这个地址有个名字叫 \`SCREEN\`。每个字节管左右相邻的**两个点**。

## 三条指令

- \`MOV R0, 0x44\`：把数字放进寄存器 R0。寄存器是 CPU 手里的小抽屉，一共 8 个：R0 到 R7，每个能装 0–255。
- \`ST [地址], R0\`：把 R0 的值**存**（store）到内存。方括号表示「这个地址里的格子」。
- \`HLT\`：停机（halt）。没有它，CPU 会一直往下跑。

\`0x44\` 是十六进制。它的好处是一眼看出两个点的颜色：左边 4，右边 4，4 号色是辣椒红。

## 地址怎么算

每行 128 个点，占 64 个字节。所以往下一行，地址加 64。汇编器可以帮你算式子：\`SCREEN + 64*60 + 31\` 就是第 60 行的正中间。

## 试一试

- 把 \`0x44\` 改成 \`0x67\`，左右两点会变成不同颜色。
- 把 60 改成 10，看它跑到上面去。
- 再加两行，点亮第三对像素。
`, `
; 第 1 课：点亮第一个像素

    MOV R0, 0x44               ; 两个 4 号色（辣椒红）的点
    ST  [SCREEN + 64*60 + 31], R0
    ST  [SCREEN + 64*61 + 31], R0

    MOV R0, 0x77               ; 换成 7 号色（葱绿）
    ST  [SCREEN + 64*60 + 33], R0
    ST  [SCREEN + 64*61 + 33], R0

    HLT                        ; 停机
`),
  L('寄存器与算术', `
一个点一个点地写显存太慢了。TOFU-8 有一块**绘图芯片**：告诉它坐标、大小、颜色，再下一个命令，它就替你画好。

## 和芯片说话

芯片的寄存器也长在内存里，用 \`ST\` 写入：

- \`GX\` \`GY\`：位置　\`GW\` \`GH\`：宽和高
- \`GCOL\`：颜色 0–15
- \`GCMD\`：命令。写入 \`CMD_BOX\` 的一瞬间，矩形就画出来

## 让 CPU 做算术

- \`ADD R0, 20\`：R0 加 20
- \`SUB R0, 5\`：R0 减 5
- \`SHL R0, 1\`：左移一位，等于乘 2

寄存器只有 8 位，最大 255。\`250 + 10\` 会绕回成 4，同时**进位标志 C** 变成 1。你可以在右边「调试」页的标志位那里看到它。

## 试一试

- 在屏幕右下方再画第四个方块。
- 按「单步」一条一条执行，看寄存器的数字怎么变化。把鼠标停在任何指令上，会出现说明。
`, `
; 第 2 课：寄存器与算术

    MOV R0, 20          ; X = 20
    ST  [GX], R0
    MOV R1, 30          ; Y = 30
    ST  [GY], R1
    MOV R2, 16          ; 边长 16
    ST  [GW], R2
    ST  [GH], R2
    MOV R3, 6           ; 蛋黄色
    ST  [GCOL], R3
    MOV R4, CMD_BOX
    ST  [GCMD], R4      ; 画！

    ADD R0, 24          ; X 往右 24
    ST  [GX], R0
    INC R3              ; 下一个颜色
    ST  [GCOL], R3
    ST  [GCMD], R4      ; 其他设置不变，再画一次

    ADD R0, 24
    ST  [GX], R0
    SHL R2, 1           ; 边长乘 2
    ST  [GH], R2        ; 这次画高一点
    INC R3
    ST  [GCOL], R3
    ST  [GCMD], R4

    HLT
`),
  L('循环：让机器重复劳动', `
上一课画三个方块写了三段几乎一样的代码。计算机最擅长重复，让它自己来。

## 标签和跳转

\`名字:\` 是**标签**，给代码中的一个位置起名，中文也可以。跳转指令能让 CPU 回到那里：

- \`JMP 标签\`：无条件跳过去
- \`DJNZ R7, 标签\`：R7 减一，**不是 0 就跳**。一条指令完成「数数 + 判断」，专门用来写循环

## 嵌套循环

循环里面可以再放循环。示例用外层走行、内层走列，64 个方块只需要十几条指令。

## 局部标签

以点开头的标签如 \`.列\` 只属于它上面的那个普通标签。这样每段程序都能有自己的 \`.循环\`，不会重名。

## 试一试

- 把 \`XOR R3, R2\` 换成 \`ADD R3, R2\` 或 \`AND R3, R2\`，看看图案。
- 把方块边长 14 改成 15，缝隙会变窄。
`, `
; 第 3 课：循环

    MOV R0, 14
    ST  [GW], R0        ; 每块宽高都是 14
    ST  [GH], R0

    MOV R2, 0           ; R2 = 行号
每行:
    MOV R1, 0           ; R1 = 列号
.列:
    MOV R0, R1
    SHL R0, 4           ; 列号 × 16 = X
    ST  [GX], R0
    MOV R0, R2
    SHL R0, 4           ; 行号 × 16 = Y
    ST  [GY], R0

    MOV R3, R1          ; 用行号和列号「搅拌」出颜色
    XOR R3, R2
    INC R3
    ST  [GCOL], R3

    MOV R0, CMD_BOX
    ST  [GCMD], R0

    INC R1
    CMP R1, 8           ; 和 8 比较
    JNZ .列             ; 不相等就继续这一行

    INC R2
    CMP R2, 8
    JNZ 每行

    HLT
`),
  L('动起来：帧、按键与判断', `
动画就是很快地「擦掉、移动、重画」。TOFU-8 每秒刷新 60 次，每次叫一**帧**。

## 主循环

几乎所有游戏都长这样：

\`\`\`
主循环:
    WAIT          ; 等下一帧
    读按键
    改变位置
    重画
    JMP 主循环
\`\`\`

没有 \`WAIT\`，CPU 会以每秒几十万圈的速度狂奔，什么都看不清。

## 读手柄

\`PAD\` 里的每一位对应一个键。\`TST R0, BTN_LEFT\` 只检查「左」这一位：没按时结果是 0，**零标志 Z** 为 1，于是 \`JZ\` 跳过移动。

- \`JZ\`：结果为 0 时跳（比较后就是「相等」）
- \`JNZ\`：不为 0 时跳
- \`JC\`：比较后「小于」时跳
- \`JNC\`：比较后「大于等于」时跳

运行后**点一下屏幕**，再按方向键。

## 试一试

- 去掉清屏的那三行，方块会留下痕迹，变成一支画笔。
- 让方块每次移动 2 个点。
- 按 Z（\`BTN_A\`）时改变颜色。
`, `
; 第 4 课：按键与动画

    MOV R1, 56          ; R1 = X
    MOV R2, 56          ; R2 = Y

主循环:
    WAIT                ; 等待下一帧

    LD  R0, [PAD]       ; 读手柄
    TST R0, BTN_LEFT
    JZ  .不左
    DEC R1
.不左:
    TST R0, BTN_RIGHT
    JZ  .不右
    INC R1
.不右:
    TST R0, BTN_UP
    JZ  .不上
    DEC R2
.不上:
    TST R0, BTN_DOWN
    JZ  .不下
    INC R2
.不下:

    MOV R3, 11          ; 用深蓝色清屏
    ST  [GCOL], R3
    MOV R3, CMD_CLS
    ST  [GCMD], R3

    ST  [GX], R1        ; 在新位置画方块
    ST  [GY], R2
    MOV R3, 16
    ST  [GW], R3
    ST  [GH], R3
    MOV R3, 1
    ST  [GCOL], R3
    MOV R3, CMD_BOX
    ST  [GCMD], R3

    JMP 主循环
`),
  L('精灵：会飞的小图片', `
每帧重画整个屏幕很费劲。硬件**精灵**是漂浮在画面上的 8×8 图片：改坐标它就移动，背景完全不受影响。一共 64 个。

## 图案从哪来

图案放在 \`TILES\` 区域，每个 32 字节。有两种做法：

- 在「精灵」页用鼠标画，会保存在卡带里
- 在代码里用 \`.pix\` 画，每个字符是一个点，\`.\` 表示透明。这一课用这种

\`.org\` 指定接下来的内容放在哪个地址。1 号图案的位置是 \`TILES + 1*32\`。

## 精灵表

\`SPRITES\` 开始，每个精灵 4 个字节：**X、Y、图案编号、属性**。属性写 \`SPR_ON\` 才会显示，还能加上 \`SPR_FLIPX\` 左右翻转。

## 间接寻址

\`P0\` 到 \`P3\` 是**寄存器对**，由两个 8 位寄存器拼成 16 位，正好装得下地址（P1 就是 R2 和 R3，所以把 P1 当指针时，别再把 R2、R3 挪作他用，这是最常见的失误）。\`ST [P1+], R0\` 把 R0 写到 P1 指向的地方，然后 P1 自动加一。连续写一串数据时非常顺手。

## 试一试

- 把 \`8\` 只小鸟改成 \`16\` 只。
- 修改 \`.pix\` 里的数字，给小鸟换颜色。
`, `
; 第 5 课：精灵

鸟数 = 8

    MOV R0, 10
    ST  [GCOL], R0
    MOV R0, CMD_CLS     ; 背景只画这一次
    ST  [GCMD], R0

    MOV R5, 0           ; R5 = 时间
主循环:
    WAIT
    INC R5
    MOV P1, SPRITES     ; P1 指向精灵表开头
    MOV R7, 鸟数
.每只:
    ; X = 时间 + 编号*16，到 256 自动绕回
    MOV R0, R7
    SHL R0, 4
    ADD R0, R5
    ST  [P1+], R0

    ; Y = 编号*12 + 波浪表[(时间/4 + 编号) 取低 3 位]
    MOV R1, R5
    SHR R1, 2
    ADD R1, R7
    AND R1, 7
    LD  R4, [波浪+R1]
    MOV R0, R7
    MOV R1, 12
    MUL R0, R1
    ADD R0, R4
    ST  [P1+], R0

    ; 图案：每 8 帧在 1 号和 2 号之间切换，翅膀就扇起来了
    MOV R0, R5
    SHR R0, 3
    AND R0, 1
    INC R0
    ST  [P1+], R0

    MOV R0, SPR_ON
    ST  [P1+], R0
    DJNZ R7, .每只
    JMP 主循环

.data
波浪:
    .byte 0, 1, 3, 4, 5, 4, 3, 1

.org TILES + 1*32
    .pix "........"     ; 1 号图案：翅膀朝上
    .pix "..11...."
    .pix "..111..."
    .pix "...1166."
    .pix ".1111064"
    .pix "11111164"
    .pix "..1111.."
    .pix "........"

    .pix "........"     ; 2 号图案：翅膀朝下
    .pix "........"
    .pix "....66.."
    .pix ".1116066"
    .pix "11111164"
    .pix "..1111.."
    .pix "..111..."
    .pix "..11...."
`),
  L('子程序、栈与变量', `
程序变长以后，要学会把它拆成小块。

## 子程序

\`CALL 名字\` 跳到一段代码，\`RET\` 回到刚才的下一条指令。CPU 怎么记得回哪里？它把返回地址**压到栈上**。

## 栈

栈像一摞盘子，只能在最上面放和取。\`PUSH R1\` 放上去，\`POP R1\` 取回来。子程序要借用寄存器时，先 PUSH 保存，用完 POP 还原，调用它的人就不会发现东西被动过。**顺序要反着来**：后放的先取。

## 变量

寄存器只有 8 个，长期保存的东西要放进内存。\`.var 分数\` 会在自由内存里划出一个字节，之后用 \`[分数]\` 读写。\`.var 数组, 20\` 则一次划出 20 个字节。

## 数字变成文字

\`PUTC\` 只认识字符编码。数字 0 的编码是 48，也就是 \`'0'\`，所以「数字 + '0'」就是对应的字符。用除法和取余可以拆出百位、十位、个位。

## 试一试

- 在 \`画数字\` 的开头打一个断点（点击行号左侧），看看「调试」页里栈的内容。
- 按住 Z 让计数变快。
`, `
; 第 6 课：子程序、栈与变量

.var 计数               ; 0–255 的计数器
.var 暂停帧             ; 让它数得慢一点

主循环:
    WAIT
    LD  R0, [暂停帧]
    INC R0
    AND R0, 15          ; 每 16 帧加一次
    ST  [暂停帧], R0
    JNZ .跳过
    LD  R0, [计数]
    INC R0
    ST  [计数], R0
.跳过:

    MOV R0, 0           ; 清屏
    ST  [GCOL], R0
    MOV R0, CMD_CLS
    ST  [GCMD], R0

    LD  R0, [计数]
    MOV R1, 56
    MOV R2, 50
    CALL 画数字         ; 画出来

    LD  R0, [计数]
    CALL 画进度条
    JMP 主循环

; ─────────────────────────────
; 画数字：在 (R1,R2) 写出 R0 的三位十进制
; 除了标志位，不改变任何寄存器
画数字:
    PUSH R0
    PUSH R3
    PUSH R4
    ST  [GX], R1
    ST  [GY], R2
    MOV R3, 1
    ST  [GCOL], R3

    MOV R3, 100
    MOV R4, R0
    DIV R4, R3          ; 百位
    CALL .一位
    MOD R0, R3          ; 去掉百位
    MOV R3, 10
    MOV R4, R0
    DIV R4, R3          ; 十位
    CALL .一位
    MOD R0, R3          ; 剩下个位
    MOV R4, R0
    CALL .一位

    POP R4              ; 和 PUSH 的顺序相反
    POP R3
    POP R0
    RET
.一位:
    ADD R4, '0'         ; 数字变成字符
    ST  [PUTC], R4
    RET

; ─────────────────────────────
; 画进度条：长度为 R0 的一半
画进度条:
    PUSH R0
    SHR R0, 1
    ST  [GW], R0
    MOV R0, 0
    ST  [GX], R0
    MOV R0, 64
    ST  [GY], R0
    MOV R0, 6
    ST  [GH], R0
    MOV R0, 7
    ST  [GCOL], R0
    MOV R0, CMD_BOX
    ST  [GCMD], R0
    POP R0
    RET
`),
  L('毕业作品：接豆腐', `
最后一课，把学过的东西合成一个完整的小游戏：豆腐从天上掉下来，用盘子接住它。

## 声音只要三步

每个声道有自己的一组寄存器，从 \`CH0\` 开始：

- \`CH0+VOL\`：音量 0–15
- \`CH0+DECAY\`：每隔几帧音量减一，声音会自然消失
- \`CH0+NOTE\`：音符编号，60 是中央 C。**最后写它**，声音就响了

\`CH1\` 也是方波，\`CH2\` 是三角波，\`CH3\` 是噪声，适合撞击和爆炸。

## 碰撞检测

「豆腐是否落在盘子里」换成算术就是：豆腐的 X 减去盘子的 X，加上 7，结果是否小于 23。因为减法不够减时会绕回成很大的数，**一次比较就同时检查了左右两边**。这是 8 位机时代的经典技巧。

## 试一试

- 让豆腐每接住 5 块就掉得更快。
- 加入一块会扣分的「臭豆腐」。
- 做完后点「导出」，把卡带文件发给朋友。

恭喜毕业！接下来可以看看「手册」里的完整指令表，或者打开其他示例拆开研究。
`, `
; 第 7 课：接豆腐
; 左右键移动盘子，漏掉 3 块游戏结束，按 Z 重新开始

盘子Y = 112

.var 盘子X
.var 豆腐X
.var 豆腐Y
.var 速度
.var 分数
.var 漏掉

新游戏:
    MOV R0, 56
    ST  [盘子X], R0
    MOV R0, 0
    ST  [分数], R0
    ST  [漏掉], R0
    MOV R0, 1
    ST  [速度], R0
    CALL 新豆腐

主循环:
    WAIT
    CALL 移动盘子
    CALL 移动豆腐
    CALL 画面
    LD  R0, [漏掉]
    CMP R0, 3
    JC  主循环          ; 漏掉不到 3 块，继续

游戏结束:
    MOV P2, 结束语      ; 不能用 P1：下面要用 R2，而 P1 就是 R3:R2
    MOV R1, 46
    MOV R2, 56
    CALL 写字
.等待:
    WAIT
    LD  R0, [PADNEW]    ; 只看「刚刚按下」的键
    TST R0, BTN_A
    JZ  .等待
    JMP 新游戏

; ───────── 逻辑 ─────────
新豆腐:
    RND R0
    MOV R1, 120
    MOD R0, R1          ; 0–119
    ST  [豆腐X], R0
    MOV R0, 0
    ST  [豆腐Y], R0
    RET

移动盘子:
    LD  R0, [PAD]
    LD  R1, [盘子X]
    TST R0, BTN_LEFT
    JZ  .不左
    SUB R1, 2
    JNC .不左
    MOV R1, 0
.不左:
    TST R0, BTN_RIGHT
    JZ  .不右
    ADD R1, 2
    CMP R1, 112
    JC  .不右
    MOV R1, 112
.不右:
    ST  [盘子X], R1
    RET

移动豆腐:
    LD  R0, [豆腐Y]
    LD  R1, [速度]
    ADD R0, R1
    ST  [豆腐Y], R0
    CMP R0, 盘子Y - 8
    JC  .完             ; 还没落到盘子的高度

    ; 接住了吗？ 0 <= 豆腐X - 盘子X + 7 < 23
    LD  R0, [豆腐X]
    LD  R1, [盘子X]
    SUB R0, R1
    ADD R0, 7
    CMP R0, 23
    JC  .接住

    LD  R0, [漏掉]      ; 没接住：噪声一响
    INC R0
    ST  [漏掉], R0
    MOV R1, 15
    ST  [CH3+VOL], R1
    MOV R1, 1
    ST  [CH3+DECAY], R1
    MOV R1, 50
    ST  [CH3+NOTE], R1
    JMP 新豆腐          ; 借用它的 RET 返回

.接住:
    LD  R0, [分数]
    INC R0
    ST  [分数], R0
    MOV R1, 12          ; 叮！分数越高音越高
    ST  [CH0+VOL], R1
    MOV R1, 2
    ST  [CH0+DECAY], R1
    AND R0, 15
    ADD R0, 72
    ST  [CH0+NOTE], R0

    LD  R0, [分数]      ; 每 8 分加快一次
    TST R0, 7
    JNZ 新豆腐
    LD  R1, [速度]
    INC R1
    ST  [速度], R1
    JMP 新豆腐
.完:
    RET

; ───────── 画面 ─────────
画面:
    MOV R3, 11
    ST  [GCOL], R3
    MOV R0, CMD_CLS
    ST  [GCMD], R0

    LD  R1, [盘子X]     ; 盘子：16×4
    MOV R2, 盘子Y
    MOV R3, 14
    MOV R4, 16
    MOV R5, 4
    CALL 方块

    LD  R1, [豆腐X]     ; 豆腐：8×8
    LD  R2, [豆腐Y]
    MOV R3, 1
    MOV R4, 8
    MOV R5, 8
    CALL 方块

    ; 左上角的红点表示漏掉的数量
    LD  R7, [漏掉]
    MOV R1, 2
    MOV R2, 2
    MOV R3, 4
    MOV R4, 4
    MOV R5, 4
    INC R7
    JMP .数完了吗
.红点:
    CALL 方块
    ADD R1, 6
.数完了吗:
    DJNZ R7, .红点

    ; 右上角的分数
    MOV R0, 112
    ST  [GX], R0
    MOV R0, 2
    ST  [GY], R0
    MOV R0, 6
    ST  [GCOL], R0
    LD  R0, [分数]
    MOV R1, R0
    MOV R2, 10
    DIV R0, R2
    MOD R0, R2
    ADD R0, '0'
    ST  [PUTC], R0
    MOD R1, R2
    ADD R1, '0'
    ST  [PUTC], R1
    RET

; 位置 (R1,R2)，颜色 R3，大小 R4×R5
方块:
    ST  [GX], R1
    ST  [GY], R2
    ST  [GCOL], R3
    ST  [GW], R4
    ST  [GH], R5
    MOV R0, CMD_BOX
    ST  [GCMD], R0
    RET

写字:
    ST  [GX], R1
    ST  [GY], R2
    MOV R0, 1
    ST  [GCOL], R0
.下一个:
    LD  R0, [P2+]
    TST R0, 0xFF
    JZ  .完
    ST  [PUTC], R0
    JMP .下一个
.完:
    RET

.data
结束语:
    .byte "GAME OVER", 0
`),
];

export const LESSONS = list.map((l, i) => ({ ...l, id: 'lesson' + (i + 1) }));
