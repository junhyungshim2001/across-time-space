# 리드 스위치 3개 시험 (보드에 저장하지 않고 한 번 실행)
#   실행: py -m mpremote connect COM4 run test_reed.py
#   끝내기: Ctrl+C -> 보드의 RST 버튼을 누르면 케이블카 프로그램(main.py)이 다시 시작
#
# 배선: 모듈 S -> GPIO, 가운데(+) -> 3.3V 줄, - -> GND 줄  (5V 줄 금지)
# KY-021 안에는 10k 풀업 저항이 있어서 보통 "평소 1, 자석이 오면 0" 이 나옵니다.
from machine import Pin
import time

# (장소, GPIO 번호): 4번 한국, 5번 샌프란시스코, 6번 버지니아 비치
REEDS = [("KR", 4), ("SF", 5), ("VA", 6)]

# PULL_UP: 아직 연결하지 않은 핀도 1로 고정되어 값이 흔들리지 않게 합니다.
pins = [Pin(number, Pin.IN, Pin.PULL_UP) for _, number in REEDS]

print("Bring the magnet close to each reed switch. Ctrl+C to stop.")
last = None
while True:
    values = [pin.value() for pin in pins]
    if values != last:                      # 값이 바뀔 때만 한 줄 출력
        print("  ".join("%s=%d" % (name, value) for (name, _), value in zip(REEDS, values)))
        last = values
    time.sleep_ms(20)                       # 0.02초마다 확인
