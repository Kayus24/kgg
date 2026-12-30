package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Same contract as android-wrapper/.../KggDriveSyncTransport.java: allowlisted
// exercise fields only. Anything unknown (such as patient data) is refused.
const (
	maxDocBytes  = 8_000_000
	maxExercises = 2000
)

var (
	errInvalidDoc = errors.New("invalid_payload")
	identityRe    = regexp.MustCompile(`^[A-Za-z0-9._-]{1,96}$`)
	digestRe      = regexp.MustCompile(`^[a-f0-9]{64}$`)
	controlRe     = regexp.MustCompile(`[\x00-\x1f\x7f]`)
	secretParamRe = regexp.MustCompile(`(?i)token|secret|api.?key`)

	envelopeKeys = keySet("kind version schema scopes appVersion exportedAt roomId privacy origin exerciseBank packages tombstones mediaBlobs")
	exerciseKeys = keySet("id name aliases nameDe nameEn sets unit weightUnit loadUnit metricUnit measure side videoUrl videoLabel media progressionGroupId progressionMainId progressionVariants shared createdAt updatedAt syncRevision")
	stageKeys    = keySet("id groupId name nameDe nameEn order sourceId sets unit weightUnit loadUnit metricUnit measure side videoUrl videoLabel media")
	mediaKeys    = keySet("id type mime width height")
	imageTypes   = keySet("image/jpeg image/png image/webp")
	policyKeys   = keySet("patients secrets debugPayloads rawData")
	nestedKeys   = keySet("media progressionVariants syncRevision")
)

type object = map[string]any

func keySet(names string) map[string]bool {
	set := map[string]bool{}
	for _, name := range strings.Fields(names) {
		set[name] = true
	}
	return set
}

// The check functions panic with errInvalidDoc; parseSyncDoc recovers it.
func must(ok bool) {
	if !ok {
		panic(errInvalidDoc)
	}
}

func asObject(v any) object   { o, ok := v.(object); must(ok); return o }
func asArray(v any) []any     { a, ok := v.([]any); must(ok); return a }
func asString(v any) string   { s, ok := v.(string); must(ok); return s }
func asTime(v any)            { _, err := time.Parse(time.RFC3339Nano, asString(v)); must(err == nil) }
func asIdentity(v any) string { s := asString(v); must(identityRe.MatchString(s)); return s }

func allowed(o object, set map[string]bool) {
	for key := range o {
		must(set[key])
	}
}

func scalars(o object, nested map[string]bool) {
	for key, value := range o {
		if nested[key] {
			continue
		}
		switch value.(type) {
		case string, json.Number, bool:
		default:
			must(false)
		}
	}
}

func checkVideo(raw string) {
	if raw == "" {
		return
	}
	u, err := url.Parse(strings.ReplaceAll(raw, " ", "%20"))
	must(err == nil && (strings.EqualFold(u.Scheme, "https") || strings.EqualFold(u.Scheme, "http")) && u.Host != "" && u.User == nil)
	query, err := url.ParseQuery(u.RawQuery)
	must(err == nil)
	for key := range query {
		must(!secretParamRe.MatchString(key))
	}
}

func checkExercise(o object, stage bool, media map[string]string) {
	if stage {
		allowed(o, stageKeys)
	} else {
		allowed(o, exerciseKeys)
	}
	scalars(o, nestedKeys)
	id := asString(o["id"])
	must((stage || id != "") && len(id) <= 160 && strings.TrimSpace(asString(o["name"])) != "")
	if v, ok := o["nameDe"]; ok {
		name := asString(v)
		must(len([]rune(name)) <= 200 && !controlRe.MatchString(name))
	}
	if v, ok := o["videoUrl"]; ok {
		checkVideo(asString(v))
	}
	if v, ok := o["media"]; ok {
		items := asArray(v)
		must(len(items) <= 32)
		for _, raw := range items {
			item := asObject(raw)
			allowed(item, mediaKeys)
			scalars(item, nil)
			mediaID, mime := asString(item["id"]), asString(item["mime"])
			must(mediaID != "" && len(mediaID) <= 160 && imageTypes[mime] && asString(item["type"]) == "image")
			prior, seen := media[mediaID]
			must(!seen || prior == mime)
			media[mediaID] = mime
		}
	}
	if stage {
		return
	}
	for _, key := range []string{"createdAt", "updatedAt"} {
		if v, ok := o[key]; ok {
			asTime(v)
		}
	}
	if v, ok := o["syncRevision"]; ok {
		revision := asObject(v)
		allowed(revision, keySet("counter deviceId"))
		number, isNumber := revision["counter"].(json.Number)
		must(isNumber)
		counter, err := number.Int64()
		must(err == nil && counter >= 0 && counter <= 9_007_199_254_740_991)
		if device := asString(revision["deviceId"]); device != "" {
			asIdentity(device)
		}
	}
	if v, ok := o["progressionVariants"]; ok {
		variants := asArray(v)
		must(len(variants) <= 32)
		for _, raw := range variants {
			checkExercise(asObject(raw), true, media)
		}
	}
}

func decodeStrict(raw []byte, into any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if err := decoder.Decode(into); err != nil {
		return err
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errInvalidDoc
	}
	return nil
}

// parseSyncDoc validates a device document and returns it re-encoded, with the
// sender's name replaced by the account name the server knows.
func parseSyncDoc(raw []byte, room, accountName string) (encoded []byte, device string, err error) {
	defer func() {
		if r := recover(); r != nil {
			if r != any(errInvalidDoc) {
				panic(r)
			}
			encoded, device, err = nil, "", errInvalidDoc
		}
	}()
	var doc object
	must(len(raw) <= maxDocBytes && decodeStrict(raw, &doc) == nil && doc != nil)
	allowed(doc, envelopeKeys)
	version, isNumber := doc["version"].(json.Number)
	must(asString(doc["kind"]) == "kgg_cross_data_safe_sync" && asString(doc["schema"]) == "exercise-bank-packages-v2" && isNumber && version.String() == "2")
	asTime(doc["exportedAt"])
	if v, ok := doc["appVersion"]; ok {
		asString(v)
	}
	privacy := asObject(doc["privacy"])
	allowed(privacy, policyKeys)
	for key := range policyKeys {
		must(privacy[key] == false)
	}
	scopes := asArray(doc["scopes"])
	must(len(scopes) == 1 && scopes[0] == "exerciseBank" && len(asArray(doc["packages"])) == 0)
	origin := asObject(doc["origin"])
	allowed(origin, keySet("deviceId therapistId displayName roomId"))
	scalars(origin, nil)
	device = asIdentity(origin["deviceId"])
	must(asString(doc["roomId"]) == room && asString(origin["roomId"]) == room)
	origin["displayName"] = accountName

	media := map[string]string{}
	ids := map[string]bool{}
	exercises := asArray(doc["exerciseBank"])
	must(len(exercises) <= maxExercises)
	for _, item := range exercises {
		exercise := asObject(item)
		checkExercise(exercise, false, media)
		id := exercise["id"].(string)
		must(!ids[id])
		ids[id] = true
	}
	tombstones := asObject(doc["tombstones"])
	allowed(tombstones, keySet("exerciseBank"))
	for _, raw := range asArray(tombstones["exerciseBank"]) {
		item := asObject(raw)
		allowed(item, keySet("id deleted updatedAt"))
		must(asString(item["id"]) != "" && item["deleted"] == true)
		asTime(item["updatedAt"])
	}
	supplied := map[string]bool{}
	if v, ok := doc["mediaBlobs"]; ok {
		for _, raw := range asArray(v) {
			blob := asObject(raw)
			allowed(blob, keySet("id mime sha256 base64"))
			id, digest := asString(blob["id"]), asString(blob["sha256"])
			mime, referenced := media[id]
			must(referenced && !supplied[id] && asString(blob["mime"]) == mime && digestRe.MatchString(digest))
			supplied[id] = true
			data, err := base64.StdEncoding.Strict().DecodeString(asString(blob["base64"]))
			must(err == nil && len(data) > 0 && len(data) <= 2_000_000)
			sum := sha256.Sum256(data)
			must(hex.EncodeToString(sum[:]) == digest)
		}
	}
	must(len(supplied) == len(media))

	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	must(encoder.Encode(doc) == nil && out.Len() <= maxDocBytes)
	return bytes.TrimSpace(out.Bytes()), device, nil
}
