package de.kgg.app;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The "App öffnen" link of the join page. Only the exact form is accepted; the app still asks before it connects. */
final class KggPracticeLink {
    private static final Pattern LINK = Pattern.compile(
            "kggpraxis://beitritt\\?(a=\\d{1,3}(?:\\.\\d{1,3}){3}:\\d{1,5}&f=[a-f0-9]{64}&c=[a-f0-9]{32})&k=(neu|alt)");

    final String invite;
    final String choice;

    private KggPracticeLink(String invite, String choice) { this.invite = invite; this.choice = choice; }

    static boolean isPracticeLink(String raw) { return raw != null && raw.startsWith("kggpraxis:"); }

    /** Null when the link is not valid. */
    static KggPracticeLink parse(String raw) {
        Matcher match = LINK.matcher(raw == null ? "" : raw);
        return match.matches() ? new KggPracticeLink("https://kayus24.github.io/kgg/beitritt/#" + match.group(1), match.group(2)) : null;
    }
}
