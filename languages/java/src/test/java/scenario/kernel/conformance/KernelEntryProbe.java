package scenario.kernel.conformance;

import java.util.regex.Matcher;
import java.util.regex.Pattern;
import scenario.kernel.kernel.bootstrap.KernelEntry;

/**
 * Runs the real process entry, {@link KernelEntry#main}, with arguments that
 * travel as ASCII {@code \\uXXXX} escapes, so a suite can hand the process
 * non-ASCII arguments whatever the host's argument encoding.
 */
public final class KernelEntryProbe {
    private static final Pattern ESCAPE = Pattern.compile("\\\\u([0-9a-fA-F]{4})");

    private KernelEntryProbe() {}

    public static void main(String[] args) {
        String[] decoded = new String[args.length];
        for (int index = 0; index < args.length; index++) {
            Matcher escape = ESCAPE.matcher(args[index]);
            StringBuilder text = new StringBuilder();
            while (escape.find()) {
                escape.appendReplacement(text, Matcher.quoteReplacement(
                    String.valueOf((char) Integer.parseInt(escape.group(1), 16))));
            }
            escape.appendTail(text);
            decoded[index] = text.toString();
        }
        KernelEntry.main(decoded);
    }
}
