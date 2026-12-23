#!/usr/bin/env python3
"""Uji live Jasdor v2.3 di API produksi dengan akun tes berlabel jelas.
Order tes dibatalkan di akhir; akun tes tertinggal (tidak ada endpoint hapus).
"""
import base64, json, struct, subprocess, time, zlib

API = 'https://chat-app-sigma-pearl.vercel.app/api/jasdor'
SUFFIX = str(int(time.time()))[-8:]
passed = 0

def call(body, expect_ok=True):
    r = subprocess.run(
        ['curl', '-s', '--max-time', '30', '-X', 'POST', API,
         '-H', 'Content-Type: application/json', '-d', json.dumps(body)],
        capture_output=True, text=True)
    try:
        data = json.loads(r.stdout)
    except Exception:
        raise SystemExit(f'Respons bukan JSON untuk {body.get("action")}: {r.stdout[:200]}')
    if expect_ok and not data.get('ok'):
        raise SystemExit(f'GAGAL {body.get("action")}: {data}')
    return data

def check(name, cond):
    global passed
    if not cond:
        raise SystemExit(f'GAGAL cek: {name}')
    passed += 1
    print('ok -', name)

def tiny_png_data_url():
    # PNG 8x8 oranye dibuat programatis.
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = b''.join(b'\x00' + b'\xf9\x73\x16' * 8 for _ in range(8))
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', 8, 8, 8, 2, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw))
           + chunk(b'IEND', b''))
    return 'data:image/png;base64,' + base64.b64encode(png).decode()

def main():
    ping = call({'action': 'ping'})
    check('ping version 5', ping.get('version') == 5)

    cust = call({'action': 'register', 'role': 'customer',
                 'name': 'Tes V23 Customer', 'identity': f'tesv23c{SUFFIX}@example.com',
                 'password': 'tesv23pass'})
    drv = call({'action': 'register', 'role': 'driver',
                'name': 'Tes V23 Driver', 'identity': f'tesv23d{SUFFIX}@example.com',
                'password': 'tesv23pass', 'ktp': '1234567890123456',
                'vehicle': 'Motor', 'plate': 'AA 0000 TS'})
    third = call({'action': 'register', 'role': 'customer',
                  'name': 'Tes V23 Pihak Ketiga', 'identity': f'tesv23x{SUFFIX}@example.com',
                  'password': 'tesv23pass'})
    ct, dt, xt = cust['token'], drv['token'], third['token']
    check('register 3 akun tes', all([ct, dt, xt]))

    # Foto profil driver unggah, tampil di me.
    photo = tiny_png_data_url()
    r = call({'action': 'updateProfilePhoto', 'token': dt, 'image': photo})
    check('foto profil driver tersimpan', r['user'].get('photo') == photo)
    bad = call({'action': 'updateProfilePhoto', 'token': dt,
                'image': 'data:image/png;base64,' + base64.b64encode(b'bukan gambar').decode()},
               expect_ok=False)
    check('foto palsu ditolak', not bad.get('ok'))

    call({'action': 'setOnline', 'token': dt, 'online': True,
          'lat': -7.316, 'lng': 110.182})
    order = call({'action': 'createOrder', 'token': ct, 'category': 'Beli Makanan',
                  'description': 'Order tes v2.3, abaikan dan akan dibatalkan',
                  'pickupAddress': 'Warung tes', 'destAddress': 'Rumah tes',
                  'pickupLat': -7.316, 'pickupLng': 110.182,
                  'destLat': -7.320, 'destLng': 110.185,
                  'estimatePrice': 20000})['order']
    oid = order['id']
    check('order tes tercipta', bool(oid))

    acc = call({'action': 'acceptOrder', 'token': dt, 'orderId': oid})['order']
    check('driver menerima + foto driver di order', acc.get('driverPhoto') == photo)

    # Pihak ketiga tidak bisa melihat order aktif.
    denied = call({'action': 'getOrder', 'token': xt, 'orderId': oid}, expect_ok=False)
    check('pihak ketiga ditolak getOrder', not denied.get('ok'))

    call({'action': 'sendChat', 'token': dt, 'orderId': oid,
          'text': 'Halo kak, ini chat tes v2.3'})
    notifs = call({'action': 'listNotifications', 'token': ct})
    kinds = [n['kind'] for n in notifs['notifications']]
    check('riwayat notif customer ada chat+status', 'chat' in kinds and 'status' in kinds)
    check('unread count benar', notifs['unread'] == sum(
        1 for n in notifs['notifications'] if not n['read']) and notifs['unread'] >= 2)
    chat_notif = next(n for n in notifs['notifications'] if n['kind'] == 'chat')
    check('foto pengirim di riwayat notif', chat_notif.get('senderPhoto') == photo)
    check('tidak ada nomor HP di riwayat', 'example.com' not in json.dumps(notifs))

    call({'action': 'markNotificationRead', 'token': ct, 'notifId': chat_notif['id']})
    notifs2 = call({'action': 'listNotifications', 'token': ct})
    check('mark read satu', notifs2['unread'] == notifs['unread'] - 1)
    call({'action': 'markNotificationRead', 'token': ct, 'all': True})
    notifs3 = call({'action': 'listNotifications', 'token': ct})
    check('mark read semua', notifs3['unread'] == 0)

    # Signaling panggilan.
    sdp_offer = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n'
    started = call({'action': 'callStart', 'token': ct, 'orderId': oid, 'sdp': sdp_offer})
    call_id = started['call']['id']
    check('callStart ringing', started['call']['status'] == 'ringing')
    check('tidak ada nomor HP di call', 'example.com' not in json.dumps(started))
    incoming = call({'action': 'callIncoming', 'token': dt})
    check('driver melihat panggilan masuk + offer',
          incoming.get('call') and incoming['call']['id'] == call_id
          and incoming['call'].get('remoteSdp') == sdp_offer)
    denied2 = call({'action': 'callGet', 'token': xt, 'callId': call_id}, expect_ok=False)
    check('pihak ketiga ditolak callGet', not denied2.get('ok'))
    denied3 = call({'action': 'callStart', 'token': xt, 'orderId': oid, 'sdp': sdp_offer},
                   expect_ok=False)
    check('pihak ketiga ditolak callStart', not denied3.get('ok'))
    dup = call({'action': 'callStart', 'token': dt, 'orderId': oid, 'sdp': sdp_offer},
               expect_ok=False)
    check('panggilan kedua bersamaan ditolak', not dup.get('ok'))

    sdp_answer = 'v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n'
    answered = call({'action': 'callAnswer', 'token': dt, 'callId': call_id, 'sdp': sdp_answer})
    check('callAnswer accepted', answered['call']['status'] == 'accepted')
    ice = 'candidate:1 1 udp 2122260223 192.168.1.10 54321 typ host'
    call({'action': 'callIce', 'token': ct, 'callId': call_id, 'candidate': ice})
    call({'action': 'callIce', 'token': dt, 'callId': call_id, 'candidate': ice})
    got = call({'action': 'callGet', 'token': dt, 'callId': call_id})
    check('ICE customer sampai ke driver', ice in got['call'].get('remoteIce', []))
    got2 = call({'action': 'callGet', 'token': ct, 'callId': call_id})
    check('answer + ICE driver sampai ke customer',
          got2['call'].get('remoteSdp') == sdp_answer
          and ice in got2['call'].get('remoteIce', []))
    ended = call({'action': 'callEnd', 'token': ct, 'callId': call_id, 'reason': 'ended'})
    check('callEnd ended', ended['call']['status'] == 'ended')

    # Panggilan ditolak tercatat di riwayat.
    started2 = call({'action': 'callStart', 'token': dt, 'orderId': oid, 'sdp': sdp_offer})
    call({'action': 'callEnd', 'token': ct, 'callId': started2['call']['id'],
          'reason': 'rejected'})
    notifs4 = call({'action': 'listNotifications', 'token': dt})
    check('panggilan ditolak masuk riwayat driver',
          any(n['kind'].startswith('call') for n in notifs4['notifications']))

    # Bersihkan: batalkan order tes, driver offline, hapus foto.
    call({'action': 'updateStatus', 'token': ct, 'orderId': oid, 'statusV2': 'CANCELLED'})
    call({'action': 'setOnline', 'token': dt, 'online': False})
    r = call({'action': 'updateProfilePhoto', 'token': dt, 'image': ''})
    check('foto profil terhapus + order tes dibatalkan', r['user'].get('photo') == '')
    denied4 = call({'action': 'callStart', 'token': ct, 'orderId': oid, 'sdp': sdp_offer},
                   expect_ok=False)
    check('order batal tidak bisa ditelepon', not denied4.get('ok'))

    print(f'\nLIVE v2.3: {passed} cek lolos. Akun tes suffix {SUFFIX} tertinggal, '
          'order tes dibatalkan, driver offline.')

if __name__ == '__main__':
    main()
