# 보드의 main.py 로 저장하는 파일입니다. 전원이 들어오면 자동으로 실행됩니다.
# 3초 기다리는 동안 Ctrl+C 를 누르면 자동 시작을 건너뜁니다 (보드를 고칠 때 쓰는 비상구).
# 예전 것(케이블카만)으로 되돌리려면 board_main_auto.py 를 main.py 로 다시 올립니다.
import time

print("Globe + cable car auto start in 3 s (Ctrl+C to skip)")
time.sleep(3)

import globe_auto   # 이 줄에서 지구본 도착 감지 + 케이블카 조종이 시작됩니다
