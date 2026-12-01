package scenario.kernel.kernel.bootstrap;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * One delivery's lifetime (declared-read port rule D18). A provider registers a
 * release with {@link #accept}, keyed on the lifetime's identity if it keeps
 * state of its own, and the kernel runs every release once when the delivery
 * ends, in reverse order of registration and whatever the delivery's
 * disposition. A release that fails does not change the outcome. A release
 * registered after the end runs at once. The type a provider sees is the JDK's
 * {@code Consumer<AutoCloseable>}, so a host module needs no kernel type.
 */
public final class DeliveryLifetime implements Consumer<AutoCloseable> {
    /** The member of a provider's context that carries the delivery's lifetime. */
    public static final String CONTEXT_MEMBER = "deliveryLifetime";

    private final List<AutoCloseable> releases = new ArrayList<>();
    private boolean ended;

    @Override
    public void accept(AutoCloseable release) {
        if (release == null) return;
        synchronized (this) {
            if (!ended) {
                releases.add(release);
                return;
            }
        }
        run(release);
    }

    /** Ends the delivery: every registered release, last first. A second end does nothing. */
    public void end() {
        List<AutoCloseable> pending;
        synchronized (this) {
            if (ended) return;
            ended = true;
            pending = new ArrayList<>(releases);
            releases.clear();
        }
        for (int index = pending.size() - 1; index >= 0; index--) run(pending.get(index));
    }

    private static void run(AutoCloseable release) {
        try {
            release.close();
        } catch (Exception ignored) {
            // A release cannot change the delivery's disposition.
        }
    }
}
