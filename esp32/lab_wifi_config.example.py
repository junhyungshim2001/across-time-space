# 와이파이 설정 예시입니다.
# 이 파일을 lab_wifi_config.py 로 복사한 뒤 값을 채우고, 보드에 올립니다.
# lab_wifi_config.py 는 비밀번호가 들어가므로 저장소에 올리지 않습니다 (.gitignore 에 적혀 있습니다).

WIFI_SSID = "YOUR_WIFI_NAME"          # 2.4 GHz 와이파이 이름 (ESP32는 5 GHz에 붙지 못합니다)
WIFI_PASSWORD = "YOUR_WIFI_PASSWORD"

# 여러 곳에서 쓸 때: 위에서부터 차례로 시도합니다 (집, 폰 핫스팟 등)
WIFI_NETWORKS = [
    (WIFI_SSID, WIFI_PASSWORD),
]
