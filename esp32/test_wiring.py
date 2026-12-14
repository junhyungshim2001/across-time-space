# LED 신호선 3개 확인 (LED 없이, 보드에 저장하지 않고 한 번 실행)
#   실행: py -m mpremote connect COM4 run test_wiring.py
#   끝나면 보드의 RST 버튼을 누르면 지구본 프로그램이 다시 시작.
#
# 확인하는 것
#   1부: GPIO1, GPIO2, GPIO12 선이 GND나 전원 줄, 또는 서로에게 닿아 있지 않은지
#   2부: 핀을 하나씩 4초 동안 HIGH로 유지 (멀티미터가 있으면 5V가 나오는지 잼)
# 확인하지 못하는 것
#   선이 "맞는 칩 다리"에 꽂혔는지. 이것은 LED를 켜거나 멀티미터로 재야 알 수 있음.
from machine import Pin
import neopixel
import time

# (장소, GPIO 번호, 칩 입력 구멍, 칩 출력이 나오는 줄)
SIGNALS = [("KR", 1, "c13", 22), ("SF", 2, "c16", 25), ("VA", 12, "h17", 28)]

board_led = neopixel.NeoPixel(Pin(48), 1)   # 보드에 붙어 있는 RGB LED


def board_color(color):
    board_led[0] = color
    board_led.write()


def read_with(number, pull):
    pin = Pin(number, Pin.IN, pull)         # 입력으로만 읽으므로 어디에 닿아 있어도 안전
    time.sleep_ms(20)
    return pin.value()


board_color((0, 0, 10))
print("== Part 1: signal wires ==")
all_ok = True
for name, number, hole, _ in SIGNALS:
    up = read_with(number, Pin.PULL_UP)      # 약하게 3.3V로 당김: 아무 데도 안 닿았으면 1
    down = read_with(number, Pin.PULL_DOWN)  # 약하게 GND로 당김: 아무 데도 안 닿았으면 0
    if up == 1 and down == 0:
        result = "OK"
    elif up == 0 and down == 0:
        result = "PROBLEM: touching GND"
        all_ok = False
    elif up == 1 and down == 1:
        result = "PROBLEM: touching 3.3V or 5V"
        all_ok = False
    else:
        result = "PROBLEM: unstable"
        all_ok = False
    print("%s GPIO%d -> %s : %s" % (name, number, hole, result))

if all_ok:                                   # 서로 닿았는지: 하나를 0으로 만들고 나머지를 읽음
    for name, number, _, _ in SIGNALS:
        Pin(number, Pin.OUT, value=0)
        for other, other_number, _, _ in SIGNALS:
            if other_number != number and read_with(other_number, Pin.PULL_UP) == 0:
                print("PROBLEM: %s and %s wires touch each other" % (name, other))
                all_ok = False
        Pin(number, Pin.IN)

if not all_ok:
    board_color((30, 0, 0))
    print("Part 1: PROBLEM found. Unplug USB and check that wire.")
else:
    print("Part 1: OK (no shorts)")
    print("== Part 2: hold each signal HIGH for 4 s (for a multimeter) ==")
    try:
        for name, number, _, row in SIGNALS:
            pin = Pin(number, Pin.OUT, value=1)
            print("%s HIGH now: row %d right side (f-j) should be about 5 V" % (name, row))
            time.sleep(4)
            pin.value(0)
            print("%s LOW" % name)
            time.sleep(1)
    finally:
        for _, number, _, _ in SIGNALS:
            Pin(number, Pin.IN)
    board_color((0, 30, 0))
    print("done. Press RST to restart the globe program.")
