"""전원만 넣으면 시작하는 지구본 + 케이블카 (MPU6050, 리드 스위치 -> MQTT)

cablecar_auto.py 에 "지구본 도착 감지"를 더한 파일입니다. 케이블카 부분은 그대로입니다.
  실행(보드에 저장하지 않고 한 번): py -m mpremote connect COM4 run globe_auto.py
  끝내기: Ctrl+C -> 보드의 RST 버튼

더한 것:
  1. 지구본의 세 장소를 0.1초마다 읽습니다.
       한국(KR)   GPIO4  리드 스위치
       샌프란(SF) GPIO5  리드 스위치
       버지니아(VA) GPIO6  접촉 스위치 (선 2개 + 호일. 리드 스위치가 깨져서 바꿨습니다)
     셋 다 "평소 1, 닿으면 0" 입니다.
  2. 0이 0.3초 동안 이어지면 "도착"으로 인정하고, 웹에 한 번만 알립니다 (떨림 거르기, 디바운싱).
  3. 도착을 알릴 때 보드 LED가 잠깐 흰색이 됩니다.

  4. 웹이 보내는 "도시 전구 색"을 받아서 지구본의 LED 3개를 그 색으로 켭니다 (웹 -> 보드).
       한국 GPIO1, 샌프란 GPIO2, 버지니아 GPIO12 (74HCT125 버퍼를 거쳐 LED의 DI로)
       웹이 정하는 색: 오전 노랑, 오후 빨강, 밤 파랑. 도착한 장소의 LED는 잠깐 흰색이 됩니다.
     보내기(센서 -> 웹)와 받기(웹 -> LED)를 같은 MQTT 연결로 합니다. 그래서 양방향입니다.

  5. MPU6050 이 없거나 선이 빠져도 멈추지 않습니다. 지구본(도착 감지)과 LED는 계속 동작합니다.
       센서가 빠지면 케이블카에 "멈춤"을 한 번 보내고, 3초마다 센서를 다시 찾습니다.
       다시 연결되면 기울기 보내기가 저절로 돌아옵니다.

보드 LED 색:  빨강 = 와이파이 연결 중 / 문제 발생
         노랑 = 시간 맞추는 중
         파랑 = MQTT 연결 중
         초록 = 기울기 값을 보내는 중
         흰색 = 방금 도착을 알림 (0.3초)

와이파이·MQTT 정보는 보드 안의 lab_wifi_config.py, lab_mqtt_config.py 에서 읽습니다.
이 파일에는 비밀번호를 적지 않습니다.
"""
from machine import Pin, I2C
import network
import ntptime
import ssl
import time
import math
import json
import neopixel

from umqtt.simple import MQTTClient
import lab_wifi_config as wifi
import lab_mqtt_config as config


TOPIC = b"khu/pcomp/mpu01/sensor"      # 웹의 "MPU ID"가 mpu01 일 때 듣는 주소
DIRECTION = 1                          # 기울인 방향과 차가 가는 방향이 반대면 -1
SEND_EVERY_MS = 100                    # 0.1초마다 보냅니다
RETRY_SECONDS = 3                      # 문제가 생기면 이만큼 쉬고 다시 시도
MPU_ADDRESS = 0x68
MPU_RETRY_MS = 3000                    # 센서가 없을 때 이만큼마다 다시 찾아봅니다
PING_EVERY_MS = 10000                  # 보낼 것이 없을 때 이만큼마다 브로커에 "살아 있다"고 알립니다

STOP_MESSAGE = json.dumps({"gamma": 0, "active": False}).encode("utf-8")

# ---- 지구본: 도착 감지 ----
PLACE_TOPIC = b"khu/pcomp/globe01/place"   # 웹 지구본이 듣는 주소
# (터미널에 찍을 이름, GPIO 번호, 웹에 보낼 장소 이름). 장소 이름은 웹 js/globe.js 의 id 와 같아야 합니다.
PLACES = [("KR", 4, "sasaek"), ("SF", 5, "sf"), ("VA", 6, "virginia")]
ARRIVE_MS = 300                        # 0이 이만큼(0.3초) 이어져야 "도착"으로 인정합니다

# 보드에 붙어 있는 RGB LED (GPIO 48). 숫자를 작게 써서 눈부시지 않게 합니다.
led = neopixel.NeoPixel(Pin(48), 1)
RED, YELLOW, BLUE, GREEN, OFF = (16, 0, 0), (12, 8, 0), (0, 0, 16), (0, 12, 0), (0, 0, 0)
WHITE = (10, 10, 10)

# ---- 지구본: 도시 LED (웹 -> 보드) ----
LED_TOPIC = b"khu/pcomp/globe01/led"       # 웹이 전구 색을 보내는 주소
LED_PINS = [1, 2, 12]                      # PLACES 와 같은 순서: 한국, 샌프란, 버지니아
# 웹이 보내는 색 이름 -> (빨강, 초록, 파랑). 0~255 중 작은 값을 써서 눈부심과 전류를 줄입니다.
CITY_COLORS = {"yellow": (40, 28, 0), "red": (40, 0, 0), "blue": (0, 0, 40)}
CITY_WHITE = (30, 30, 30)                  # 도착했을 때 잠깐 켜는 흰색
LED_REFRESH_MS = 1000                      # 색이 그대로여도 1초마다 다시 보냅니다 (아래 설명)
city_leds = [neopixel.NeoPixel(Pin(number, Pin.OUT), 1) for number in LED_PINS]
city_color = [OFF] * len(LED_PINS)         # 웹에서 받은 색. 아직 못 받았으면 꺼 둡니다
city_shown = [None] * len(LED_PINS)        # 지금 LED에 실제로 켜져 있는 색


def show(color):
    led[0] = color
    led.write()


def show_city(index, color):
    # 색이 바뀔 때만 LED에 보냅니다. 다만 1초마다 city_shown 을 지워서 한 번씩 다시 보내게 합니다.
    # 이유: WS2812 LED는 전원이 잠깐만 끊겨도 꺼진 채로 다시 켜집니다. 눌러 붙인 선이 흔들려
    # 꺼졌을 때, 색을 다시 보내 주지 않으면 계속 꺼져 있습니다.
    if city_shown[index] != color:
        city_leds[index][0] = color
        city_leds[index].write()
        city_shown[index] = color


def on_led_message(topic, payload):
    # 웹이 보낸 메시지가 도착하면 불립니다. 예: {"sasaek": "red", "sf": "blue", "virginia": "blue"}
    # 여기서는 "어떤 색으로 켤지"만 적어 둡니다. 실제로 켜는 일은 run_once 의 반복문이 합니다.
    if topic != LED_TOPIC:
        return
    try:
        colors = json.loads(payload)
    except ValueError:                     # 깨진 메시지는 버립니다
        return
    if not isinstance(colors, dict):
        return
    for i, (name, _, place) in enumerate(PLACES):
        wanted = colors.get(place)
        if isinstance(wanted, str) and wanted in CITY_COLORS and CITY_COLORS[wanted] != city_color[i]:
            city_color[i] = CITY_COLORS[wanted]
            print("LED:", name, "->", wanted)


def signed_16(high, low):
    # 센서는 값을 2바이트로 나눠 보냅니다. 합친 뒤 음수 범위를 되살립니다.
    value = (high << 8) | low
    if value >= 32768:
        value -= 65536
    return value


def wifi_networks():
    # lab_wifi_config.py 에 WIFI_NETWORKS 목록이 있으면 그 순서대로 시도합니다.
    #   WIFI_NETWORKS = [("집 와이파이 이름", "비밀번호"), ("iPhone", "비밀번호")]
    # 목록이 없으면 기존처럼 WIFI_SSID 하나만 씁니다.
    return getattr(wifi, "WIFI_NETWORKS", [(wifi.WIFI_SSID, wifi.WIFI_PASSWORD)])


skip_ssid = None      # 방금 "인터넷이 안 됐던" 와이파이 이름. 다음에는 다른 것부터 시도합니다


def connect_wifi():
    global skip_ssid
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)

    skipped, skip_ssid = skip_ssid, None
    # 보드는 켜지면 마지막에 쓰던 와이파이에 스스로 다시 붙습니다.
    # 이미 붙어 있고, 방금 "인터넷이 안 됐던" 곳이 아니라면 그대로 씁니다.
    if wlan.isconnected() and wlan.config("essid") != skipped:
        return wlan

    # 목록 순서대로 시도합니다. 인터넷이 안 됐던 와이파이는 맨 뒤로 보냅니다.
    # (MicroPython의 정렬은 값이 같은 것들의 순서를 보장하지 않아서, 정렬 대신 직접 순서를 만듭니다)
    networks = [n for n in wifi_networks() if n[0] != skipped] +                [n for n in wifi_networks() if n[0] == skipped]
    for ssid, password in networks:
        print("Wi-Fi: connecting to", ssid, "...")
        try:
            wlan.disconnect()          # 이전 연결이나 시도를 정리합니다
        except OSError:
            pass
        time.sleep_ms(300)
        wlan.connect(ssid, password)

        start = time.ticks_ms()
        while not wlan.isconnected():
            if time.ticks_diff(time.ticks_ms(), start) > 10000:   # 10초 안에 안 붙으면 다음으로
                break
            time.sleep_ms(200)

        if wlan.isconnected():
            print("Wi-Fi: OK", ssid, wlan.ifconfig()[0])
            return wlan
        print("Wi-Fi: could not join", ssid)

    raise OSError("Wi-Fi not connected")


def sync_time():
    # 보안 연결(TLS)은 인증서 유효기간을 확인하므로 시계가 맞아야 합니다.
    # 전원을 껐다 켜면 시계가 초기화되어서, 켤 때마다 인터넷 시간으로 맞춥니다.
    # 와이파이에 붙었어도 그 와이파이가 인터넷에 연결돼 있지 않으면 여기서 실패합니다.
    # 한 번 시도에 몇 초씩 걸리므로, 멈춘 것처럼 보이지 않게 시도할 때마다 알립니다.
    ntptime.timeout = 2
    for attempt in range(3):
        print("Time sync: try", attempt + 1, "of 3...")
        try:
            ntptime.settime()
            print("Time sync: OK", time.gmtime()[:6])
            return
        except OSError:
            time.sleep(1)

    if time.gmtime()[0] < 2025:
        raise OSError("no internet through this Wi-Fi? (time sync failed)")
    print("Time sync failed, using existing clock", time.gmtime()[:6])


def open_mpu():
    # 센서를 깨웁니다. 센서가 없거나 선이 빠져 있으면 None 을 돌려줍니다.
    # 예전에는 여기서 프로그램 전체가 멈췄습니다. 지금은 센서 없이도 지구본과 LED가 동작합니다.
    try:
        i2c = I2C(0, sda=Pin(8), scl=Pin(9), freq=100000)
        i2c.writeto_mem(MPU_ADDRESS, 0x6B, b"\x01")    # 잠자기 해제
        i2c.writeto_mem(MPU_ADDRESS, 0x1C, b"\x00")    # 가속도 범위 ±2g
        return i2c
    except OSError:                                    # 센서가 대답하지 않음
        return None


def read_tilt(i2c):
    # 기울기 두 개를 돌려줍니다: (좌우 gamma, 앞뒤 beta), 단위는 도
    data = i2c.readfrom_mem(MPU_ADDRESS, 0x3B, 6)
    ax = signed_16(data[0], data[1]) / 16384
    ay = signed_16(data[2], data[3]) / 16384
    az = signed_16(data[4], data[5]) / 16384
    # 중력이 Y축으로 얼마나 걸리는지로 좌우 기울기 각도를 구합니다
    gamma = math.atan2(ay, math.sqrt(ax * ax + az * az)) * 180 / math.pi
    # 같은 방법으로, 중력이 X축으로 얼마나 걸리는지로 앞뒤 기울기 각도를 구합니다 (술래잡기에서 씁니다)
    beta = math.atan2(ax, math.sqrt(ay * ay + az * az)) * 180 / math.pi
    return DIRECTION * gamma, beta


def open_places():
    # PULL_UP: 핀을 보드 안의 저항으로 3.3V 쪽에 묶어 둡니다. 그래서 평소 값은 1입니다.
    # 자석이 오거나(리드 스위치) 호일이 닿으면(접촉 스위치) 핀이 GND와 이어져 0이 됩니다.
    return [Pin(number, Pin.IN, Pin.PULL_UP) for _, number, _ in PLACES]


def check_places(pins, since, sent, now):
    # 방금 "도착"이 확정된 장소들을 돌려줍니다. 장소마다 한 번만 알립니다.
    #   since[i]: i번째 장소가 0이 된 시각 (떨어져 있으면 None)
    #   sent[i] : 이번 도착을 이미 알렸는지
    arrived = []
    for i, pin in enumerate(pins):
        if pin.value() == 1:               # 떨어져 있음: 기록을 지우고 다음 도착을 기다립니다
            since[i] = None
            sent[i] = False
        elif since[i] is None:             # 방금 0이 됨: 시각만 적어 둡니다
            since[i] = now
        elif not sent[i] and time.ticks_diff(now, since[i]) >= ARRIVE_MS:
            sent[i] = True                 # 0.3초 동안 계속 0이었음: 도착 확정
            arrived.append(PLACES[i])
    return arrived


def connect_mqtt():
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    tls.verify_mode = ssl.CERT_REQUIRED
    tls.load_verify_locations(cafile=config.MQTT_CA_FILE)

    client = MQTTClient(
        client_id=config.MQTT_CLIENT_ID.encode("utf-8"),
        server=config.MQTT_HOST,
        port=config.MQTT_PORT,
        user=config.MQTT_USER.encode("utf-8"),
        password=config.MQTT_PASSWORD.encode("utf-8"),
        keepalive=30,
        ssl=tls,
    )
    # 유언(LWT): 보드가 갑자기 꺼지면 브로커가 대신 "멈춤"을 보내 줍니다
    client.set_last_will(TOPIC, STOP_MESSAGE, retain=False, qos=0)
    client.set_callback(on_led_message)    # 메시지를 받으면 부를 함수를 정해 둡니다
    print("MQTT: connecting...")
    client.connect()
    client.subscribe(LED_TOPIC)            # 구독: "이 주소로 오는 메시지를 나에게도 보내 줘"
    print("MQTT: OK, listening to", LED_TOPIC.decode())
    return client


def run_once():
    global skip_ssid
    show(RED)
    i2c = open_mpu()                   # 센서가 없으면 None. 그래도 계속 진행합니다
    if i2c is None:
        print("MPU6050: not found. Globe and LEDs still work. Looking again every 3 s.")
    pins = open_places()
    since = [None] * len(pins)
    sent = [False] * len(pins)
    wlan = connect_wifi()
    try:
        show(YELLOW)
        sync_time()
        show(BLUE)
        client = connect_mqtt()
    except OSError:
        # 이 와이파이로는 인터넷(시간 맞추기나 MQTT)이 안 됩니다.
        # 끊고, 다음에는 다른 와이파이부터 시도합니다.
        skip_ssid = wlan.config("essid")
        wlan.disconnect()
        raise
    show(GREEN)
    print("Publishing to", TOPIC.decode(), "- tilt the MPU6050. Ctrl+C to stop.")
    print("Globe: watching", ", ".join("%s(GPIO%d)" % (name, number) for name, number, _ in PLACES))
    flash_until = time.ticks_ms()      # 이 시각까지 LED를 흰색으로 둡니다
    flash_place = None                 # 방금 도착한 장소의 번호 (PLACES 에서 몇 번째인지)
    shown = GREEN
    next_mpu_try = time.ticks_add(time.ticks_ms(), MPU_RETRY_MS)   # 센서를 다시 찾아볼 시각
    last_sent = time.ticks_ms()        # 브로커에 마지막으로 무언가 보낸 시각
    last_refresh = time.ticks_ms()     # 도시 LED에 색을 마지막으로 다시 보낸 시각

    sample = 0
    try:
        while True:
            if not wlan.isconnected():
                raise OSError("Wi-Fi lost")

            tilt = None                            # 이번에 읽은 기울기. 센서가 없으면 None 으로 남습니다
            if i2c is not None:
                try:
                    tilt = read_tilt(i2c)
                except OSError:                    # 읽다가 실패: 선이 빠졌습니다
                    i2c = None
                    client.publish(TOPIC, STOP_MESSAGE, retain=False, qos=0)   # 케이블카를 멈춥니다
                    last_sent = time.ticks_ms()
                    next_mpu_try = time.ticks_add(last_sent, MPU_RETRY_MS)
                    print("MPU6050: lost. Globe and LEDs keep working.")
            elif time.ticks_diff(time.ticks_ms(), next_mpu_try) >= 0:
                i2c = open_mpu()                   # 3초마다 센서를 다시 찾아봅니다
                next_mpu_try = time.ticks_add(time.ticks_ms(), MPU_RETRY_MS)
                if i2c is not None:
                    print("MPU6050: connected again")

            if tilt is not None:
                gamma, beta = tilt
                # gamma: 케이블카와 술래잡기의 좌우, beta: 술래잡기의 앞뒤. 케이블카는 gamma만 봅니다
                message = json.dumps({"gamma": gamma, "beta": beta, "active": True}).encode("utf-8")
                client.publish(TOPIC, message, retain=False, qos=0)
                last_sent = time.ticks_ms()
            elif time.ticks_diff(time.ticks_ms(), last_sent) >= PING_EVERY_MS:
                # 기울기를 안 보내는 동안에는 조용해서, 브로커가 "꺼졌나?" 하고 연결을 끊을 수 있습니다.
                # 그래서 10초마다 짧은 신호(ping)를 보냅니다.
                client.ping()
                last_sent = time.ticks_ms()

            # 지구본: 도착이 확정된 장소가 있으면 같은 MQTT 연결로 한 번 알립니다
            now = time.ticks_ms()
            for arrived in check_places(pins, since, sent, now):
                name, _, place = arrived
                message = json.dumps({"place": place}).encode("utf-8")
                client.publish(PLACE_TOPIC, message, retain=False, qos=0)
                print("Arrived:", name, "->", PLACE_TOPIC.decode(), message.decode())
                flash_until = time.ticks_add(now, 300)
                flash_place = PLACES.index(arrived)

            # 웹이 보낸 전구 색이 와 있는지 확인합니다. 와 있으면 on_led_message 가 불립니다.
            # 없으면 기다리지 않고 바로 넘어갑니다 (기다리면 기울기 보내기가 멈춥니다).
            client.check_msg()

            flashing = time.ticks_diff(flash_until, now) > 0
            color = WHITE if flashing else GREEN
            if color != shown:                     # 색이 바뀔 때만 LED를 다시 씁니다
                show(color)
                shown = color
            if time.ticks_diff(now, last_refresh) >= LED_REFRESH_MS:
                last_refresh = now
                for i in range(len(city_leds)):    # "켜져 있는 색" 기록을 지워서 아래에서 다시 보내게 합니다
                    city_shown[i] = None
            for i in range(len(city_leds)):        # 도시 LED: 받은 색으로, 방금 도착한 곳만 잠깐 흰색
                show_city(i, CITY_WHITE if flashing and i == flash_place else city_color[i])

            if sample % 20 == 0:                   # 2초에 한 번만 화면에 찍습니다
                if tilt is not None:
                    print("gamma: %7.2f deg   beta: %7.2f deg" % (gamma, beta))
                else:
                    print("MPU6050: not connected (globe and LEDs still work)")
            sample += 1
            time.sleep_ms(SEND_EVERY_MS)
    finally:
        # 어떤 이유로 끝나든 "멈춤"을 보내고 끊습니다
        try:
            client.publish(TOPIC, STOP_MESSAGE, retain=False, qos=0)
            client.disconnect()
        except OSError:
            pass


def run():
    while True:
        try:
            run_once()
        except KeyboardInterrupt:                  # Ctrl+C: 완전히 멈춥니다
            show(OFF)
            for i in range(len(city_leds)):
                show_city(i, OFF)
            print("Stopped. Cable car will stop.")
            return
        except Exception as error:                 # 그 밖의 문제: 잠깐 쉬고 다시 시도
            show(RED)
            print("Problem:", error, "- retry in", RETRY_SECONDS, "s")
            time.sleep(RETRY_SECONDS)


run()
