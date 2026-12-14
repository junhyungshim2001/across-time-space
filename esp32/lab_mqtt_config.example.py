# MQTT(EMQX Cloud) 설정 예시입니다.
# 이 파일을 lab_mqtt_config.py 로 복사한 뒤 값을 채우고, 보드에 올립니다.
# lab_mqtt_config.py 는 비밀번호가 들어가므로 저장소에 올리지 않습니다 (.gitignore 에 적혀 있습니다).

MQTT_HOST = "YOUR_DEPLOYMENT.emqxsl.com"   # EMQX Cloud 배포의 Connection Address
MQTT_PORT = 8883                            # 보드는 TLS 포트(8883), 웹 페이지는 WebSocket 포트(8084)를 씁니다

MQTT_USER = "YOUR_BOARD_USERNAME"           # 보드용 계정 (웹 페이지용 계정과 따로 만듭니다)
MQTT_PASSWORD = "YOUR_BOARD_PASSWORD"

MQTT_CLIENT_ID = "esp32-globe01"            # 같은 브로커에 붙는 기기마다 달라야 합니다
MQTT_CA_FILE = "/emqxsl-ca.der"             # 보드에 함께 올리는 EMQX 인증서 파일 (EMQX 콘솔에서 내려받아 DER로 변환)
