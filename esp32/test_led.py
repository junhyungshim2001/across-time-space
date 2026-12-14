# WS2812 LED 3개 시험 (74HCT125 버퍼를 거쳐 연결, 보드에 저장하지 않고 한 번 실행)
#   실행: py -m mpremote connect COM4 run test_led.py
#   끝나면 LED가 꺼집니다. 보드의 RST 버튼을 누르면 케이블카 프로그램이 다시 시작.
#
# 배선: GPIO1 -> 버퍼 1A, GPIO2 -> 2A, GPIO12 -> 3A
#       버퍼 1Y/2Y/3Y -> 330옴 -> 각 LED의 DIN,  LED VCC -> 5V 줄,  GND -> GND 줄
from machine import Pin
import neopixel
import time

# (장소, GPIO 번호): 핀마다 LED 1개씩
LEDS = [("KR", 1), ("SF", 2), ("VA", 12)]
strips = [neopixel.NeoPixel(Pin(number, Pin.OUT), 1) for _, number in LEDS]

DIM = 40                                    # 밝기 0~255 중 40: 눈부심과 전류를 줄임


def show(index, color):
    strips[index][0] = color                # (빨강, 초록, 파랑)
    strips[index].write()                   # 이 순간 색 정보가 LED로 전송됨


try:
    for name, color in [("red", (DIM, 0, 0)), ("green", (0, DIM, 0)),
                        ("blue", (0, 0, DIM)), ("white", (DIM, DIM, DIM))]:
        print("all LEDs:", name)
        for i in range(len(strips)):
            show(i, color)
        time.sleep(1.5)

    for i, (name, _) in enumerate(LEDS):    # 하나씩 켜서 어느 LED가 어느 장소인지 확인
        for j in range(len(strips)):
            show(j, (0, 0, 0))
        print("only", name)
        show(i, (DIM, DIM // 2, 0))
        time.sleep(1.5)
finally:
    for i in range(len(strips)):
        show(i, (0, 0, 0))
    print("done, LEDs off")
