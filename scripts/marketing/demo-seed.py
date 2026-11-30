"""Seeds a local demo account (and two friends) with six weeks of realistic history for marketing screenshots."""
import json, uuid, random, datetime, urllib.request, http.cookiejar, sys

# The app is app.localhost:8787. Python can't resolve *.localhost, so connect to 127.0.0.1 and
# name the app in the Host header (127.0.0.1 on its own is the marketing site).
APP = "http://app.localhost:8787"
BASE = "http://127.0.0.1:8787"
random.seed(7)
TODAY = datetime.date(2026, 11, 29)
START = TODAY - datetime.timedelta(days=42)


def session():
    jar = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def call(method, path, body=None):
        req = urllib.request.Request(BASE + "/api/" + path, method=method,
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Host": "app.localhost:8787", "Origin": APP, "Content-Type": "application/json"})
        try:
            return json.load(op.open(req))
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:300]
            print("ERR", method, path, e.code, msg, file=sys.stderr)
            return {"error": msg}
    return call, jar


def days():
    d = START
    while d < TODAY:
        yield d
        d += datetime.timedelta(days=1)


def ms(d, hour=18, minute=0):
    return f"{d.isoformat()}T{hour:02d}:{minute:02d}:00"


def make_user(email, first, last):
    call, jar = session()
    pw = "Demo-" + uuid.uuid4().hex
    r = call("POST", "signup", {"email": email, "firstName": first, "lastName": last, "password": pw})
    if "error" in r:
        sys.exit("signup failed: " + r["error"])
    return call, jar, pw


# ---------- the demo user ----------
call, jar, pw = make_user("demo-jordan@example.test", "Jordan", "Reyes")

folders = {n: call("POST", "folders", {"name": n})["folder"]["id"] for n in ["Push", "Pull", "Legs", "Cardio"]}
LIFTS = {
    # name: (catalog id, folder, start lb, end lb, reps)
    "Bench Press": ("Barbell_Bench_Press_-_Medium_Grip", "Push", 155, 190, 8),
    "Incline Dumbbell Press": ("Incline_Dumbbell_Press", "Push", 50, 65, 10),
    "Overhead Press": ("Standing_Military_Press", "Push", 85, 105, 8),
    "Lateral Raise": ("Side_Lateral_Raise", "Push", 15, 22.5, 12),
    "Triceps Pushdown": ("Triceps_Pushdown", "Push", 40, 55, 12),
    "Deadlift": ("Barbell_Deadlift", "Pull", 245, 295, 5),
    "Pull-Ups": ("Pullups", "Pull", 0, 0, 8),
    "Barbell Row": ("Bent_Over_Barbell_Row", "Pull", 125, 150, 8),
    "Lat Pulldown": ("Wide-Grip_Lat_Pulldown", "Pull", 110, 135, 10),
    "Dumbbell Curl": ("Dumbbell_Bicep_Curl", "Pull", 25, 32.5, 10),
    "Back Squat": ("Barbell_Squat", "Legs", 185, 230, 6),
    "Romanian Deadlift": ("Romanian_Deadlift", "Legs", 155, 190, 8),
    "Leg Press": ("Leg_Press", "Legs", 270, 340, 10),
    "Leg Curl": ("Lying_Leg_Curls", "Legs", 70, 90, 12),
}
ex = {}
for name, (cat, folder, *_rest) in LIFTS.items():
    ex[name] = call("POST", "exercises", {"name": name, "catalogId": cat, "folderId": folders[folder]})["exercise"]["id"]
run = call("POST", "exercises", {"name": "Treadmill Run", "catalogId": "Running_Treadmill", "folderId": folders["Cardio"],
                                 "kind": "cardio", "icon": "run", "tracks": "time_distance", "distUnit": "mi", "targetSec": 1800})["exercise"]["id"]

DAY_PLAN = {
    0: ("Push", ["Bench Press", "Incline Dumbbell Press", "Overhead Press", "Lateral Raise", "Triceps Pushdown"]),  # Mon
    1: ("Pull", ["Deadlift", "Pull-Ups", "Barbell Row", "Lat Pulldown", "Dumbbell Curl"]),  # Tue
    3: ("Legs", ["Back Squat", "Romanian Deadlift", "Leg Press", "Leg Curl"]),  # Thu
    6: ("Upper", ["Bench Press", "Barbell Row", "Overhead Press", "Lat Pulldown", "Dumbbell Curl"]),  # Sun
}
# app weekdays: 0 = Sunday
plan_days = [{"weekday": (wd + 1) % 7, "name": nm,
              "exercises": [{"exerciseId": ex[n], "sets": 3, "repsLow": LIFTS[n][4] - 2, "repsHigh": LIFTS[n][4] + 2,
                             "restSec": 150 if LIFTS[n][2] > 150 else 90} for n in lst]}
             for wd, (nm, lst) in DAY_PLAN.items()]
p = call("POST", "coach", {"manual": {"goal": "gain", "days": plan_days}})
plan_id = p["plan"]["id"]
print(call("POST", f"coach/plans/{plan_id}/start", {}).get("plan", {}).get("status"), file=sys.stderr)
call("PUT", "coach/profile", {"brainBreaks": True, "cardio": "run"})

span = (TODAY - START).days


def weight_on(name, d):
    _, _, a, b, _ = LIFTS[name]
    if a == 0:
        return 0
    t = (d - START).days / span
    w = a + (b - a) * t
    step = 2.5 if b < 60 else 5
    return round(w / step) * step


for d in days():
    wd = d.weekday()
    if wd in DAY_PLAN and not (d == START + datetime.timedelta(days=17) and wd == 3):  # one missed leg day
        hour = 17 + random.randint(0, 2)
        minute = 0
        for n in DAY_PLAN[wd][1]:
            for s in range(3):
                reps = LIFTS[n][4] + random.choice([0, 0, 1, -1]) - (1 if s == 2 else 0)
                body = {"day": d.isoformat(), "weight": weight_on(n, d), "unit": "lb", "reps": max(reps, 3), "loggedAt": ms(d, hour, minute)}
                call("POST", f"exercises/{ex[n]}/sets", body)
                minute += 3
                if minute >= 60:
                    hour, minute = hour + 1, minute - 60
    if wd in (2, 5):  # Wed, Sat runs
        call("POST", f"exercises/{run}/sets", {"day": d.isoformat(), "durationSec": random.choice([1500, 1680, 1800, 1920]), "distance": random.choice([2.6, 2.9, 3.1, 3.3]), "distanceUnit": "mi", "loggedAt": ms(d, 7)})
    call("PUT", "water", {"day": d.isoformat(), "glasses": random.choice([7, 8, 8, 9, 10])})
    if random.random() < 0.55:
        call("POST", "puzzles", {"day": d.isoformat(), "size": random.choice([4, 6, 6, 9]), "seconds": random.randint(70, 420), "mistakes": random.randint(0, 2)})
    for meal, (nm, kcal, pr, c, f) in [("breakfast", ("Greek yogurt & berries", 320, 28, 38, 6)),
                                      ("lunch", ("Chicken rice bowl", 680, 52, 78, 16)),
                                      ("dinner", ("Salmon, potatoes & greens", 760, 48, 62, 30)),
                                      ("snack", ("Protein shake", 240, 40, 10, 4))]:
        if random.random() < 0.85:
            call("POST", "meals", {"day": d.isoformat(), "meal": meal, "name": nm, "kcal": kcal, "protein": pr, "carbs": c, "fat": f, "source": "custom"})

# today: breakfast and lunch in, some water, a brain break; today's Upper session still to do
t = TODAY.isoformat()
call("POST", "meals", {"day": t, "meal": "breakfast", "name": "Oats, banana & peanut butter", "kcal": 520, "protein": 22, "carbs": 74, "fat": 16, "source": "custom"})
call("POST", "meals", {"day": t, "meal": "lunch", "name": "Turkey wrap", "kcal": 610, "protein": 46, "carbs": 58, "fat": 18, "source": "custom"})
call("PUT", "water", {"day": t, "glasses": 5})
call("POST", "puzzles", {"day": t, "size": 6, "seconds": 142, "mistakes": 0})
call("PUT", "goals", {"kcal": 2700, "protein": 180, "carbs": 300, "fat": 80, "weight": 178, "weightUnit": "lb", "sex": "male",
                      "birthYear": 1996, "heightCm": 180, "activity": "moderate", "plan": "gain", "pace": "steady"})

code = call("GET", "squad")["code"]

# ---------- friends ----------
for email, first, last, lift, w in [("demo-maya@example.test", "Maya", "Chen", "Back Squat", 155), ("demo-chris@example.test", "Chris", "Ortiz", "Bench Press", 205)]:
    fc, _, _ = make_user(email, first, last)
    eid = fc("POST", "exercises", {"name": lift, "catalogId": LIFTS[lift][0]})["exercise"]["id"]
    for back in range(1, 40):
        d = TODAY - datetime.timedelta(days=back)
        fc("PUT", "water", {"day": d.isoformat(), "glasses": 8})
        if back % 2:
            for _ in range(4):
                fc("POST", f"exercises/{eid}/sets", {"day": d.isoformat(), "weight": w - back // 4 * 5, "unit": "lb", "reps": 6})
    fc("POST", "feed", {"kind": "workout", "day": (TODAY - datetime.timedelta(days=1)).isoformat(), "title": f"{lift} day", "sets": 16, "exercises": 5, "minutes": 52})
    fc("POST", "squad/friends", {"code": code})

print(json.dumps({"code": code, "plan": plan_id, "cookie": [c.value for c in jar if c.name == "session"][0]}))
