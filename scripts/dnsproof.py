#!/usr/bin/env python3
"""
Proves to the certificate authority that this server may hold a certificate for a name whose DNS is at 20i.
It places one TXT record through the 20i API, waits until 20i's nameservers show it, and takes it away afterwards.

  dnsproof.py check NAME     reads the records and changes nothing
  dnsproof.py trial NAME     places a harmless test record, waits for it to show, removes it
  dnsproof.py add            called by certbot before the check   (reads CERTBOT_DOMAIN, CERTBOT_VALIDATION)
  dnsproof.py remove         called by certbot after the check

It only ever adds a TXT record of its own and only ever deletes the record holding the exact text it placed.
The 20i key is read from a file only root can read. It is never printed.
"""
import base64, json, os, shutil, subprocess, sys, time, urllib.error, urllib.request

ETC = os.environ.get("PEARL_ETC", "/etc/pearlos")
API = os.environ.get("PEARL_TWENTYI_BASE", "https://api.20i.com").rstrip("/")
WAIT = int(os.environ.get("PEARL_DNS_WAIT", "600"))


def die(msg):
    print("dnsproof: " + msg, file=sys.stderr)
    sys.exit(1)


def say(msg):
    print("dnsproof: " + msg, file=sys.stderr, flush=True)


def read(name):
    try:
        with open(os.path.join(ETC, name)) as f:
            return f.read().strip()
    except OSError:
        return ""


def zone_of(name):
    """The domain whose DNS 20i hosts. Saved by the set up; otherwise the name with its first part taken off."""
    z = read("zone")
    if z and (name == z or name.endswith("." + z)):
        return z
    return name.split(".", 1)[1] if name.count(".") >= 2 else name


def call(path, body=None):
    key = read("20i.key")
    if not key:
        die("no 20i key is saved. Run: sh scripts/owndomain.sh key")
    headers = {"Authorization": "Bearer " + base64.b64encode(key.encode()).decode(), "Accept": "application/json", "User-Agent": "pearlos-dnsproof"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(API + path, data=data, headers=headers, method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            text = r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        raise RuntimeError("20i answered %s to %s %s: %s" % (e.code, req.get_method(), path, e.read().decode("utf-8", "replace")[:300]))
    except OSError as e:
        raise RuntimeError("could not reach 20i: %s" % e)
    try:
        out = json.loads(text)
    except ValueError:
        return text
    # some answers come wrapped as { code, success, message, result }
    if isinstance(out, dict) and "result" in out and "success" in out:
        return out["result"]
    return out


def dns_path(zone):
    return "/package/%s/domain/%s/dns" % (zone, zone)


def records(zone):
    """Every record in the zone as a flat list of dicts, whatever shape 20i gives them in."""
    out = call(dns_path(zone))
    recs = out.get("records", out) if isinstance(out, dict) else out
    flat = []
    if isinstance(recs, dict):  # keyed by type, or by id
        for k, v in recs.items():
            if isinstance(v, list):
                flat += [dict(x, type=x.get("type", k)) for x in v if isinstance(x, dict)]
            elif isinstance(v, dict):
                flat.append(dict(v, id=v.get("id", k)))
    elif isinstance(recs, list):
        flat = [x for x in recs if isinstance(x, dict)]
    return flat


def rec_id(rec):
    for k in ("id", "ref", "recordId", "record_id"):
        if rec.get(k) not in (None, ""):
            return str(rec[k])
    return None


def holding(zone, text):
    """The records whose content is exactly the text we placed (quotes ignored)."""
    hits = []
    for r in records(zone):
        if str(r.get("type", "TXT")).upper() != "TXT":
            continue
        if any(isinstance(v, str) and v.strip().strip('"') == text for v in r.values()):
            hits.append(r)
    return hits


def nameservers(zone):
    if not shutil.which("dig"):
        return []
    out = subprocess.run(["dig", "+short", "NS", zone], capture_output=True, text=True, timeout=30).stdout
    return [l.strip().rstrip(".") for l in out.splitlines() if l.strip() and " " not in l.strip()]


def shown_by(ns, fqdn, text):
    out = subprocess.run(["dig", "+short", "+time=5", "+tries=1", "TXT", fqdn, "@" + ns], capture_output=True, text=True, timeout=30).stdout
    return text in out.replace('" "', "").replace('"', "")


def wait_visible(zone, fqdn, text):
    ns = nameservers(zone)
    if not ns:
        say("cannot ask the nameservers directly (dig is missing), so waiting two minutes")
        time.sleep(0 if os.environ.get("PEARL_DNS_NOWAIT") else 120)
        return
    start = time.time()
    while True:
        missing = [n for n in ns if not shown_by(n, fqdn, text)]
        if not missing:
            break
        if time.time() - start > WAIT:
            die("the record was accepted by 20i but these nameservers still do not show it after %d seconds: %s" % (WAIT, ", ".join(missing)))
        time.sleep(10)
    say("all %d nameservers show the record after %d seconds" % (len(ns), time.time() - start))
    # a short pause so every copy of each nameserver has it
    time.sleep(0 if os.environ.get("PEARL_DNS_NOWAIT") else 15)


def place(zone, host, text):
    call(dns_path(zone), {"new": {"TXT": [{"host": host, "txt": text}]}, "delete": []})


def take_away(zone, text):
    ids = [i for i in (rec_id(r) for r in holding(zone, text)) if i]
    if not ids:
        say("nothing to remove: no record holds that text any more")
        return 0
    call(dns_path(zone), {"new": {}, "delete": ids})
    return len(ids)


def host_for(name, zone, label):
    prefix = name[: -len(zone)].rstrip(".") if name != zone else ""
    return label + ("." + prefix if prefix else "")


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd in ("add", "remove"):
        name, text = os.environ.get("CERTBOT_DOMAIN", ""), os.environ.get("CERTBOT_VALIDATION", "")
        if not name or not text:
            die("this is run by certbot, which says which name is being proved")
        zone = zone_of(name)
        host = host_for(name, zone, "_acme-challenge")
        if cmd == "add":
            try:
                place(zone, host, text)
            except RuntimeError as e:
                die(str(e))
            wait_visible(zone, host + "." + zone, text)
        else:
            try:
                take_away(zone, text)
            except RuntimeError as e:
                # a record left behind does no harm, and must not make a good certificate look like a failure
                say("could not remove the proof record (harmless, remove it by hand in 20i if you like): %s" % e)
        return
    if cmd in ("check", "trial") and len(sys.argv) > 2:
        name = sys.argv[2].lower().strip(".")
        zone = zone_of(name)
        try:
            recs = records(zone)
        except RuntimeError as e:
            die(str(e))
        kinds = {}
        for r in recs:
            kinds[str(r.get("type", "?")).upper()] = kinds.get(str(r.get("type", "?")).upper(), 0) + 1
        print("20i answered for %s: %d records (%s)" % (zone, len(recs), ", ".join("%s %d" % kv for kv in sorted(kinds.items())) or "none"))
        if recs:
            print("A record is described by: " + ", ".join(sorted(str(k) for k in recs[0].keys())))
            if not rec_id(recs[0]):
                print("WARNING: records carry no id this script recognises, so it could place a proof record but not remove it.")
        prefix = name[: -len(zone)].rstrip(".")
        for r in recs:
            h = str(r.get("host", r.get("name", ""))).rstrip(".")
            if prefix and h in (prefix, name):
                print("  now: " + json.dumps({k: v for k, v in r.items() if k != "id"}, sort_keys=True)[:200])
        if cmd == "trial":
            text = "pearlos-trial-%d" % int(time.time())
            host = host_for(name, zone, "_pearlos-trial")
            print("Placing a test record %s.%s ..." % (host, zone))
            try:
                place(zone, host, text)
                wait_visible(zone, host + "." + zone, text)
                n = take_away(zone, text)
            except RuntimeError as e:
                die(str(e))
            if n < 1:
                die("the test record was placed and seen, but could not be found again to remove it. Remove %s.%s by hand in 20i and send this line over." % (host, zone))
            print("Test record placed, seen on the nameservers and removed.")
        return
    print(__doc__.strip())
    sys.exit(2)


if __name__ == "__main__":
    main()
