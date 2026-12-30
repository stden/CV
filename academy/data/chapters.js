(function initChapters(root, factory) {
    const chapters = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = chapters;
    } else {
        root.SDA_CHAPTERS = chapters;
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, () => [
    {
        id: 'ch01-jvm-internals',
        number: 1,
        topic: 'Java Core & JVM Internals',
        title: 'Java Core, Memory Architecture, GC & Virtual Threads',
        estimatedMinutes: 45,
        summary: 'Understand JVM runtime memory, Generational G1 vs ZGC pause behaviour, JIT escape analysis, and Virtual Threads pinning in Java 17 through 25.',
        sections: [
            {
                heading: '1.1 JVM Runtime Memory, Object Headers & Escape Analysis',
                paragraphs: [
                    'A HotSpot JVM process uses far more RAM than -Xmx alone: native memory includes Metaspace, Code Cache, thread stacks, Direct ByteBuffers, and GC remembered sets. In containerized services, allocate roughly 65 to 75 percent of the container memory limit to the heap via -XX:MaxRAMPercentage rather than leaving native overhead unbudgeted.',
                    'The C2 JIT compiler applies escape analysis to decide whether a newly allocated object stays local to a thread or frame. Non-escaping objects can undergo scalar replacement (fields promoted to CPU registers) and lock elision, turning helper records or temporary builders into zero-allocation operations.'
                ],
                keyTakeaways: [
                    'Budget Heap + Metaspace + Direct Buffers + Thread Stacks inside container limits.',
                    'Prefer compact immutable records for hot-path value objects to help scalar replacement.',
                    'Distinguish live set growth (heap dump dominator tree) from high allocation rate (JFR AllocationSample).'
                ],
                codeExamples: [
                    {
                        title: 'Diagnosing Virtual Thread Pinning & Safe Bounded Concurrency (Java 21+)',
                        language: 'java',
                        code: `import java.util.concurrent.*;
import java.util.concurrent.locks.ReentrantLock;

public final class CarrierSafeClient {
    private final ReentrantLock gate = new ReentrantLock();
    private final Semaphore concurrencyLimit = new Semaphore(16);

    public String callDownstream(Callable<String> rpc) throws Exception {
        concurrencyLimit.acquire();
        try {
            gate.lock();
            try {
                return rpc.call();
            } finally {
                gate.unlock();
            }
        } finally {
            concurrencyLimit.release();
        }
    }
}`,
                        explanation: 'Replacing synchronized around blocking I/O with ReentrantLock prevents carrier thread pinning on JDK 21, while Semaphore caps downstream fan-out instead of trusting unbounded thread creation.'
                    }
                ]
            },
            {
                heading: '1.2 Garbage Collection: G1GC vs Generational ZGC',
                paragraphs: [
                    'G1GC balances throughput and predictable pause targets by partitioning the heap into regions and collecting garbage-dense regions first. Long-lived tenured objects still trigger Mixed GCs, and humongous objects larger than half a region allocate directly in old space and fragment memory.',
                    'Generational ZGC separates young and old generations while performing concurrent marking and relocation via colored pointers and load barriers. Sub-millisecond pauses come at a small CPU and memory barrier overhead, making ZGC ideal for tail-latency-sensitive APIs once allocation rate fits concurrent reclamation speed.'
                ],
                keyTakeaways: [
                    'Never tune GC flags blindly; collect JFR recordings and GC logs under realistic allocation rates first.',
                    'Allocation stalls mean GC threads cannot keep up with allocation rate—reduce temporary byte[]/String churn.'
                ]
            },
            {
                heading: '1.3 Virtual Threads (JEP 444) & Production Safety',
                paragraphs: [
                    'Virtual threads optimize blocking I/O throughput, not CPU-bound computation. Whenever code executes synchronized or calls JNI while blocking, the virtual thread pins its platform carrier thread on JDK 21 (mitigated on newer JDK releases, yet lock minimization around network I/O remains best practice).',
                    'Never pool virtual threads; create one per task with Executors.newVirtualThreadPerTaskExecutor(), and guard scarce external connections with Semaphores rather than thread pool bounds.'
                ],
                keyTakeaways: [
                    'Virtual threads solve thread-per-request blocking scalability, not CPU starvation.',
                    'Replace ThreadLocal heavy buffers cleanly or adopt ScopedValue to avoid retaining large arrays across millions of virtual threads.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch01-q1',
                question: 'Why can a Java container receive OOMKill from Linux even when JVM Heap usage stays below -Xmx?',
                options: [
                    'Metaspace, Code Cache, thread stacks, Direct ByteBuffers, and GC metadata allocate native memory outside -Xmx.',
                    'G1GC doubles -Xmx automatically during every Mixed GC cycle.',
                    'JIT escape analysis moves Heap objects into swap space.',
                    'Virtual threads permanently disable StackOverflowError checks.'
                ],
                correctIndex: 0,
                explanation: '-Xmx caps only the Java Heap; total RSS includes Metaspace, off-heap Direct buffers, native libraries, thread stacks, and JVM internal structures.'
            },
            {
                id: 'ch01-q2',
                question: 'Which approach prevents an API backed by virtual threads from overwhelming a PostgreSQL connection pool?',
                options: [
                    'Wrap virtual threads in a fixed-size ForkJoinPool.',
                    'Rate-limit concurrent downstream work with a Semaphore or HikariCP pool queue bounds.',
                    'Disable JIT compilation with -Xint.',
                    'Replace all immutable records with ThreadLocal buffers.'
                ],
                correctIndex: 1,
                explanation: 'Virtual threads let thousands of requests start concurrently; a Semaphore or bounded connection pool provides explicit backpressure.'
            },
            {
                id: 'ch01-q3',
                question: 'What distinguishes a true memory leak from high temporary allocation rate in a GC profile?',
                options: [
                    'A memory leak shrinks old-generation live set after every Full GC.',
                    'A memory leak shows a rising post-GC live set baseline over time; high allocation rate shows flat post-GC baseline with frequent young collections.',
                    'High allocation rate throws OutOfMemoryError before any GC cycle runs.',
                    'They look identical in Java Flight Recorder.'
                ],
                correctIndex: 1,
                explanation: 'Healthy high allocation drops back to the same live-set floor after collection; a leak monotonically raises the retained live set.'
            },
            {
                id: 'ch01-q4',
                question: 'In a multi-core JVM microservice using JDK 21 virtual threads, why avoid holding synchronized across an HTTP call?',
                options: [
                    'synchronized prevents JSON serialization.',
                    'Blocking inside synchronized pins the virtual thread to its platform carrier thread, starving other virtual threads under load.',
                    'synchronized bypasses the Java Memory Model.',
                    'ReentrantLock automatically retries failed HTTP requests.'
                ],
                correctIndex: 1,
                explanation: 'Blocking inside a monitor pins the carrier thread on JDK 21; ReentrantLock unmounts cleanly while waiting.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch01-p1',
                type: 'technical',
                question: 'How would you systematically distinguish a GC pause bottleneck from an application-level lock or memory leak in a live Java service?',
                seniorExpectations: 'Checks observable evidence before tuning: GC logs / pause histograms, JFR execution/allocation sampling, thread dumps for runnable vs blocked locks, and heap dump dominator tree trend.',
                rubricPoints: [
                    'Compare post-GC retained live set trend vs young generation allocation rate',
                    'Inspect thread dumps / JFR MonitorBlocked events to rule out lock contention',
                    'Check container RSS headroom vs -Xmx, Metaspace, and Direct buffers',
                    'Verify fix under production-like allocation load before changing GC algorithm'
                ],
                sampleAnswer: 'I start with GC pause metrics and JFR: if pause time tracks young evacuation and post-GC live set stays flat, allocation churn is high; if the post-GC floor climbs steadily, I take a heap dump to find retained references in the dominator tree. Simultaneously I check thread dumps and JFR JavaMonitorEnter events to ensure latency spikes are not thread contention.'
            },
            {
                id: 'ch01-p2',
                type: 'technical',
                question: 'When would you adopt Virtual Threads and Generational ZGC in an enterprise Java backend, and when would you hold off?',
                seniorExpectations: 'Explains I/O-bound vs CPU-bound workloads, carrier pinning risk, downstream backpressure, and ZGC trade-offs.',
                rubricPoints: [
                    'Virtual threads target high-concurrency blocking I/O, not CPU-heavy workloads',
                    'Audit synchronized + ThreadLocal memory retention + add Semaphores for DB/RPC pools',
                    'ZGC trades moderate CPU/memory barrier overhead for sub-ms pauses on large heaps',
                    'Measure throughput and tail latency before rolling flags into production'
                ],
                sampleAnswer: 'Virtual threads shine in synchronous I/O services waiting on REST APIs or databases because blocked virtual threads unmount cheaply, provided we enforce backpressure with Semaphores and avoid synchronized around blocking calls. Generational ZGC makes sense when p99 pauses matter most and CPU headroom allows concurrent collection.'
            }
        ]
    },
    {
        id: 'ch02-java-concurrency',
        number: 2,
        topic: 'Java Concurrency & Coordination',
        title: 'JMM Happens-Before, Striped Locking & Backpressure',
        estimatedMinutes: 45,
        summary: 'Build deadlock-free concurrent components using Java Memory Model guarantees, ConcurrentHashMap atomics, per-key lock registries, and bounded executors.',
        sections: [
            {
                heading: '2.1 Java Memory Model (JMM) & Visibility Guarantees',
                paragraphs: [
                    'Concurrency bugs stem from missing happens-before edges: a write by Thread A is only guaranteed visible to Thread B when synchronized via volatile, monitor unlock/lock, final field publication, thread start/join, or atomic classes.',
                    'Double-checked locking requires volatile on the singleton field so another thread cannot observe a partially constructed object whose reference became visible before its fields finished initializing.'
                ],
                keyTakeaways: [
                    'volatile guarantees visibility and ordering, not compound check-then-act atomicity.',
                    'Publish immutable objects cleanly using final fields so readers observe fully constructed state.'
                ]
            },
            {
                heading: '2.2 Keyed Lock Registries & Safe Eviction Races',
                paragraphs: [
                    'Coarse global locks serialize independent entities, while per-key lock maps restore parallelism per entity ID. A classic concurrency bug occurs when one thread removes a seemingly unused lock from ConcurrentHashMap just as another thread already looked up that Lock reference and waits on it.',
                    'Safe cleanup requires pairing reference counting with conditional removal inside atomic map methods (ConcurrentHashMap.compute / computeIfPresent), decrementing only after unlocking and removing only when reservations reach zero and the map still holds that exact node.'
                ],
                keyTakeaways: [
                    'Never mutate shared HashMaps outside synchronized blocks or ConcurrentHashMap atomic compute methods.',
                    'Prevent multi-key deadlocks using deterministic total lock ordering (e.g., canonical key sort).'
                ],
                codeExamples: [
                    {
                        title: 'Thread-Safe Keyed Lock with Deterministic Reservation Cleanup',
                        language: 'java',
                        code: `import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

public final class KeyedLockManager<K> {
    private static final class Entry {
        final ReentrantLock lock = new ReentrantLock();
        final AtomicInteger refs = new AtomicInteger(0);
    }

    private final ConcurrentHashMap<K, Entry> locks = new ConcurrentHashMap<>();

    public void withLock(K key, Runnable action) {
        Entry entry = locks.compute(key, (k, existing) -> {
            Entry target = existing != null ? existing : new Entry();
            target.refs.incrementAndGet();
            return target;
        });
        entry.lock.lock();
        try {
            action.run();
        } finally {
            entry.lock.unlock();
            locks.computeIfPresent(key, (k, current) ->
                (current == entry && current.refs.decrementAndGet() == 0) ? null : current
            );
        }
    }
}`,
                        explanation: 'Reservation happens atomically inside ConcurrentHashMap.compute so a concurrent cleanup cannot remove an entry while a waiting thread still references it.'
                    }
                ]
            },
            {
                heading: '2.3 Bounded Executors & Backpressure',
                paragraphs: [
                    'Unbounded LinkedBlockingQueue executors hide downstream slowdowns by buffering unlimited requests in heap until the JVM crashes with OutOfMemoryError and latency explodes across all callers.',
                    'Use explicit bounded ArrayBlockingQueue capacity paired with CallerRunsPolicy or fast rejection (HTTP 429/503) so saturation propagates backward gracefully and preserves process stability.'
                ],
                keyTakeaways: [
                    'Always specify queue bounds, saturation policy, and meaningful thread names for diagnostics.',
                    'Remember JVM locks coordinate one process only; cross-instance mutual exclusion needs database locks or lease tokens.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch02-q1',
                question: 'Which property does volatile provide in Java that AtomicInteger.incrementAndGet() adds on top of?',
                options: [
                    'volatile guarantees mutual exclusion across multiple lines; AtomicInteger does not.',
                    'volatile ensures cross-thread visibility and ordering for single reads/writes; AtomicInteger adds lock-free CAS atomicity for read-modify-write.',
                    'volatile keeps CPU caches disabled permanently.',
                    'They have identical semantics for counter increments.'
                ],
                correctIndex: 1,
                explanation: 'count++ on a volatile int is not atomic because it performs read, add, and write separately; AtomicInteger uses CAS.'
            },
            {
                id: 'ch02-q2',
                question: 'Why does ThreadPoolExecutor with an unbounded queue pose an operational hazard in production?',
                options: [
                    'It prevents worker threads from running tasks concurrently.',
                    'Tasks accumulate indefinitely in memory during downstream slowdowns, causing OOM and extreme tail latency instead of fast rejection.',
                    'It ignores RuntimeException thrown by Runnable tasks.',
                    'corePoolSize scales above maximumPoolSize immediately.'
                ],
                correctIndex: 1,
                explanation: 'An unbounded queue never rejects requests and causes memory bloat plus expired caller timeouts.'
            },
            {
                id: 'ch02-q3',
                question: 'How do you prevent deadlock when tasks must lock two entities (sourceId and targetId) simultaneously?',
                options: [
                    'Randomly sleep before locking the second key.',
                    'Acquire locks in a consistent canonical order across all callers (such as sorted IDs).',
                    'Replace ReentrantLock with Thread.yield().',
                    'Use weak references for both keys.'
                ],
                correctIndex: 1,
                explanation: 'A strict total lock ordering breaks circular-wait conditions mathematically.'
            },
            {
                id: 'ch02-q4',
                question: 'In a multi-pod Kubernetes deployment, why is a Java ReentrantLock insufficient for exclusive payment execution?',
                options: [
                    'ReentrantLock only protects code inside one JVM instance; separate pods have independent memory spaces.',
                    'ReentrantLock is deprecated after Java 17.',
                    'ReentrantLock does not establish happens-before.',
                    'ReentrantLock blocks across HTTP requests automatically.'
                ],
                correctIndex: 0,
                explanation: 'In-process JVM locks cannot coordinate concurrent work executing across distinct container replicas.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch02-p1',
                type: 'live-coding',
                question: 'How would you implement a thread-safe per-key lock registry that never leaks memory for millions of one-time keys and never loses mutual exclusion during cleanup?',
                seniorExpectations: 'Explains lookup-vs-remove race and solves it via atomic compute reservation + exact-instance identity cleanup.',
                rubricPoints: [
                    'Identifies race where Thread B grabs Lock instance right before Thread A deletes key',
                    'Uses ConcurrentHashMap.compute to atomically increment reservation count before unlocking/waiting',
                    'Uses computeIfPresent checking reference identity and zero reservations before eviction',
                    'Explains how to stress-test contention deterministically with latches'
                ],
                sampleAnswer: 'I store a wrapper holding a ReentrantLock and an AtomicInteger reservation counter in ConcurrentHashMap. Inside compute, callers look up or create the entry and increment its reservation atomically before acquiring the lock. In finally, after unlock(), computeIfPresent decrements and removes the entry only when the map still holds that exact instance and count hits zero.'
            },
            {
                id: 'ch02-p2',
                type: 'technical',
                question: 'Compare ConcurrentHashMap, ReentrantReadWriteLock, and StampedLock: when can each cause subtle starvation or correctness bugs?',
                seniorExpectations: 'Explains read-heavy contention, non-reentrancy of StampedLock, optimistic read validation fallback, and blocking inside ConcurrentHashMap mapping functions.',
                rubricPoints: [
                    'Never perform slow I/O or cross-key locking inside ConcurrentHashMap.computeIfAbsent (bin lock risk)',
                    'StampedLock is not reentrant and its optimistic reads must validate stamp before trusting state',
                    'ReadWriteLock may starve writers under continuous reads unless configured fair',
                    'Prefer simplicity (ConcurrentHashMap or ReentrantLock) unless profiling proves read lock contention'
                ],
                sampleAnswer: 'ConcurrentHashMap gives bin-level locking, so you must keep mapping lambdas fast and side-effect-free or risk bin deadlocks. StampedLock boosts read-mostly counters via optimistic reads with tryOptimisticRead/validate, but it is non-reentrant—calling nested lock methods deadlocks the calling thread.'
            }
        ]
    },
    {
        id: 'ch03-algorithms-live-coding',
        number: 3,
        topic: 'Algorithms & Java Live Coding',
        title: 'Rate Limiters, LRU/TTL Caches, Intervals & Streaming Algorithms',
        estimatedMinutes: 45,
        summary: 'Master practical backend live-coding problems in clean, testable Java without resorting to brittle competitive-programming hacks.',
        sections: [
            {
                heading: '3.1 Production-Style Rate Limiting & Sliding Windows',
                paragraphs: [
                    'Live-coding interviews for senior backend engineers rarely test obscure dynamic programming tricks; instead they check clean concurrency, boundary edge cases, and testable abstractions such as Token Bucket or Sliding Window Rate Limiters.',
                    'Inject java.time.Clock (or LongSupplier nanos) into constructors so time-dependent expiry, refill, and window rollover can be deterministic under fast unit tests without Thread.sleep.'
                ],
                keyTakeaways: [
                    'Separate time source (Clock) from business state so time-based algorithms test in milliseconds.',
                    'Protect invariant boundaries cleanly: negative capacity, zero window, burst overflow, stale key eviction.'
                ],
                codeExamples: [
                    {
                        title: 'Thread-Safe Token Bucket Rate Limiter with Injectable Clock',
                        language: 'java',
                        code: `import java.time.Clock;
import java.util.concurrent.ConcurrentHashMap;

public final class TokenBucketLimiter {
    private static final class Bucket {
        double tokens;
        long lastRefillMillis;

        Bucket(double initialTokens, long nowMillis) {
            this.tokens = initialTokens;
            this.lastRefillMillis = nowMillis;
        }
    }

    private final double capacity;
    private final double refillPerMillis;
    private final Clock clock;
    private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();

    public TokenBucketLimiter(double capacity, double tokensPerSecond, Clock clock) {
        if (capacity <= 0 || tokensPerSecond <= 0) throw new IllegalArgumentException("Positive bounds required");
        this.capacity = capacity;
        this.refillPerMillis = tokensPerSecond / 1000.0;
        this.clock = clock;
    }

    public boolean allow(String key) {
        long now = clock.millis();
        Bucket bucket = buckets.computeIfAbsent(key, k -> new Bucket(capacity, now));
        synchronized (bucket) {
            if (now > bucket.lastRefillMillis) {
                bucket.tokens = Math.min(capacity, bucket.tokens + (now - bucket.lastRefillMillis) * refillPerMillis);
                bucket.lastRefillMillis = now;
            }
            if (bucket.tokens >= 1.0) {
                bucket.tokens -= 1.0;
                return true;
            }
            return false;
        }
    }
}`,
                        explanation: 'Synchronizes per-bucket instead of locking the entire map, avoids floating drift on negative elapsed clock jitter, and accepts an injectable Clock for deterministic tests.'
                    }
                ]
            },
            {
                heading: '3.2 Core Data Structures Used in Backend Engineering',
                paragraphs: [
                    'Interval sorting and sweeping solve scheduling conflicts, SLA window overlap, and batch deduplication in O(n log n) time. LRU eviction pairs a HashMap with a doubly linked list (or Synchronized LinkedHashMap with removeEldestEntry) for O(1) lookup and eviction.',
                    'Dependency resolution (migration ordering, DAG task pipelines) applies Kahn topological sort with an explicit cycle check whenever processed count falls short of vertex count.'
                ],
                keyTakeaways: [
                    'Choose PriorityQueue min-heap O(n log k) for top-K streams instead of sorting all elements O(n log n).',
                    'State time and space complexity upfront and verify null/empty/duplicate inputs.'
                ]
            },
            {
                heading: '3.3 Live Coding Communication Habits',
                paragraphs: [
                    'Clarify invariants, thread-safety assumptions, input sizes, and error behavior before coding. Name methods by domain intent, fail fast on invalid constructor parameters, and walk through two concrete test traces (happy path + boundary edge case) after writing the implementation.'
                ],
                keyTakeaways: [
                    'Think aloud in clear stages: constraints -> data structure -> complexity -> edge cases.',
                    'Avoid silent 10-minute coding; narrate trade-offs naturally.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch03-q1',
                question: 'Why inject java.time.Clock into a Token Bucket or TTL Cache class during a Java live-coding interview?',
                options: [
                    'Clock makes ConcurrentHashMap faster.',
                    'It enables deterministic millisecond-level unit tests without flaky Thread.sleep waits.',
                    'System.currentTimeMillis() throws SecurityException in Java 21.',
                    'Clock automatically synchronizes threads across servers.'
                ],
                correctIndex: 1,
                explanation: 'Time abstraction makes edge transitions (exact refill/expiration boundaries) deterministic and fast in JUnit.'
            },
            {
                id: 'ch03-q2',
                question: 'Which combination yields O(1) time complexity for both get and put in an in-memory LRU cache?',
                options: [
                    'TreeMap and ArrayList',
                    'HashMap + Doubly Linked List (or access-ordered LinkedHashMap under lock)',
                    'PriorityQueue + Stack',
                    'CopyOnWriteArrayList + HashSet'
                ],
                correctIndex: 1,
                explanation: 'HashMap locates nodes in O(1), while doubly linked list nodes unlink and move to head/tail in O(1).'
            },
            {
                id: 'ch03-q3',
                question: 'How does Kahn algorithm detect a cyclic dependency during build or job DAG scheduling?',
                options: [
                    'The PriorityQueue overflows Integer.MAX_VALUE.',
                    'After draining zero-indegree nodes, fewer than total vertices were emitted.',
                    'Every vertex starts with indegree equal to zero.',
                    'Topological sort ignores directed cycles.'
                ],
                correctIndex: 1,
                explanation: 'Nodes participating in or blocked by a cycle never reach zero indegree, so emitted count < vertex count.'
            },
            {
                id: 'ch03-q4',
                question: 'What time complexity does maintaining the Top 10 slowest endpoints over N = 1,000,000 log lines require with a min-heap?',
                options: [
                    'O(N^2)',
                    'O(N log K) where K = 10, and O(K) space',
                    'O(N log N) space',
                    'O(K log K) independent of N'
                ],
                correctIndex: 1,
                explanation: 'Maintaining a bounded min-heap of size K processes each item in O(log K) while holding only K items.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch03-p1',
                type: 'live-coding',
                question: 'Design and explain an O(1) thread-safe LRU cache with optional per-key TTL expiration in Java. What concurrency trade-offs apply?',
                seniorExpectations: 'Covers HashMap + doubly linked list (or LinkedHashMap), global lock vs striped/bounded eviction contention, lazy vs active TTL purge, and memory bounds.',
                rubricPoints: [
                    'Explains O(1) lookup (HashMap) + O(1) promotion/eviction (doubly linked list)',
                    'Handles synchronization on reads as well as writes since access order mutates links',
                    'Checks TTL expiry on read and discusses periodic cleanup for never-read stale keys',
                    'Injects Clock for deterministic expiration unit tests'
                ],
                sampleAnswer: 'Because LRU promotes entries on every get(), reads also mutate pointers. Either wrap access-ordered LinkedHashMap under a ReentrantLock (simpler, fast in single-JVM caches) or partition keys into N shards to cut contention. On get(), check clock against expiresAt and unlink immediately if expired, paired with bounded capacity so stale keys cannot grow unbounded.'
            },
            {
                id: 'ch03-p2',
                type: 'live-coding',
                question: 'Given a stream of merchant payout windows [start, end, rate], merge overlapping intervals or detect conflicts in O(n log n). Which edge cases break naive solutions?',
                seniorExpectations: 'Sort by start time, watch boundary equality [1,5] vs [5,8], single-element and empty arrays, and negative/reverse endpoints.',
                rubricPoints: [
                    'Sorts intervals by start ascending (then end ascending)',
                    'Clarifies inclusive vs half-open boundary semantics [1,5] & [5,8]',
                    'Validates invalid ranges where start > end upfront',
                    'Traces empty, single, nested [1,10]+[3,5], and adjacent intervals cleanly'
                ],
                sampleAnswer: 'First clarify whether [1,5] and [5,8] count as touching or overlapping—for scheduling conflicts half-open [start, end) usually allows touching. After validating inputs, sort by start time and sweep once keeping the current active end max; if next.start < current.end (or <= for closed), merge or report conflict.'
            }
        ]
    },
    {
        id: 'ch04-spring-clean-architecture',
        number: 4,
        topic: 'Spring Boot & Clean Architecture',
        title: 'Spring Proxy Mechanics, HikariCP Boundaries & Hexagonal Design',
        estimatedMinutes: 45,
        summary: 'Keep core domain logic independent of Spring, JPA, and Kafka while avoiding classic production traps with proxies, transactions, and thread pools.',
        sections: [
            {
                heading: '4.1 Clean Architecture & The Dependency Rule in Java',
                paragraphs: [
                    'The Dependency Rule states that source-code dependencies always point inward toward business policy. Pure domain records, value objects, and domain policies never import Spring annotations, JPA @Entity classes, or Jackson transport DTOs.',
                    'The Application layer defines inbound ports (use cases called by controllers or Kafka listeners) and outbound ports (repository and gateway interfaces implemented by outer infrastructure adapters). That lets you test invariants with millisecond plain JUnit suites while reserving integration containers for adapters.'
                ],
                keyTakeaways: [
                    'Separate JPA database entities from domain aggregates whenever invariants or schemas diverge.',
                    'Apply strict layering selectively to complex core workflows—avoid four redundant mapper layers for trivial CRUD read endpoints.'
                ],
                codeExamples: [
                    {
                        title: 'Pure Domain Policy + Application Outbound Port Without Spring/JPA Coupling',
                        language: 'java',
                        code: `import java.math.BigDecimal;
import java.util.Objects;

public record Money(BigDecimal amount, String currency) {
    public Money {
        Objects.requireNonNull(amount, "amount");
        Objects.requireNonNull(currency, "currency");
        if (amount.signum() <= 0) throw new IllegalArgumentException("Amount must be positive");
    }
}

public interface PaymentLedgerPort {
    void recordTransfer(String idempotencyKey, Money money);
}

public final class AuthorizePaymentUseCase {
    private final PaymentLedgerPort ledgerPort;

    public AuthorizePaymentUseCase(PaymentLedgerPort ledgerPort) {
        this.ledgerPort = ledgerPort;
    }

    public void execute(String idempotencyKey, Money money) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            throw new IllegalArgumentException("Missing idempotencyKey");
        }
        ledgerPort.recordTransfer(idempotencyKey, money);
    }
}`,
                        explanation: 'Domain validation and use-case orchestration run without any Spring container or ORM annotations, making unit verification immediate.'
                    }
                ]
            },
            {
                heading: '4.2 Spring AOP Proxies & @Transactional Pitfalls',
                paragraphs: [
                    'Spring manages @Transactional, @Async, and @Retryable using dynamic proxies wrapping the bean. Calling another annotated method on this inside the same class bypasses the proxy completely, silently ignoring transaction attributes such as REQUIRES_NEW.',
                    'Checked exceptions do not trigger Spring transaction rollback by default unless rollbackFor is declared or unchecked domain exceptions are thrown. Never execute slow external REST calls inside an open @Transactional block—that holds a scarce HikariCP database connection idle for the entire HTTP round-trip.'
                ],
                keyTakeaways: [
                    'Never wrap external HTTP calls inside @Transactional; persist state first, commit, then execute network I/O (or enqueue via outbox).',
                    'Separate collaborator beans when REQUIRES_NEW isolation must run through a Spring proxy.'
                ]
            },
            {
                heading: '4.3 Clean Code Pragmatism in Production Codebases',
                paragraphs: [
                    'Clean Code means explicit domain types, shallow nesting, early returns, contextual exceptions rather than silent catch blocks, and comments explaining why an invariant exists rather than restating syntax. Enforce SOLID practically: narrow interfaces (ISP) and strategy polymorphism (OCP) eliminate fragile mega-services.'
                ],
                keyTakeaways: [
                    'Prefer constructor injection with final fields to catch missing dependencies at compile/startup time.',
                    'Guard architecture boundaries with automated ArchUnit or module visibility rules when teams grow.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch04-q1',
                question: 'What happens when a non-transactional method inside a Spring @Service calls this.saveRecord(), where saveRecord() is marked @Transactional(propagation = REQUIRES_NEW)?',
                options: [
                    'Spring throws BeanCreationException at startup.',
                    'The internal call bypasses the Spring AOP proxy, so @Transactional semantics are ignored.',
                    'A new database connection is opened anyway by JDBC.',
                    'HotSpot inlines the proxy interceptor dynamically.'
                ],
                correctIndex: 1,
                explanation: 'Spring AOP proxies intercept calls entering through the proxy reference, not internal self-invocations via this.'
            },
            {
                id: 'ch04-q2',
                question: 'Why is executing a 2-second external HTTP call inside @Transactional dangerous under load?',
                options: [
                    'Jackson cannot serialize JSON inside transactions.',
                    'It pins a HikariCP database connection for the duration of the HTTP call, exhausting the connection pool across unrelated endpoints.',
                    'PostgreSQL automatically rolls back HTTP 200 responses.',
                    'Virtual threads disable HTTP timeouts inside transactions.'
                ],
                correctIndex: 1,
                explanation: 'Holding a DB connection idle during slow network I/O causes pool starvation cascades.'
            },
            {
                id: 'ch04-q3',
                question: 'According to Clean Architecture Dependency Rule, which module is allowed to import JPA @Entity and Spring @RestController?',
                options: [
                    'Core Domain Entities',
                    'Application Use Case Ports',
                    'Outer Interface Adapters & Infrastructure configuration',
                    'Value Objects inside the domain package'
                ],
                correctIndex: 2,
                explanation: 'Dependencies point strictly inward; frameworks and ORMs live exclusively in the outer adapter layer.'
            },
            {
                id: 'ch04-q4',
                question: 'When does strict 4-layer Clean Architecture add negative value?',
                options: [
                    'In complex payment state machines with external bank integrations.',
                    'In trivial pass-through CRUD/reporting queries where copying identical fields across 4 DTOs adds only boilerplate.',
                    'When swapping relational stores or messaging brokers.',
                    'When unit testing domain invariants without a database.'
                ],
                correctIndex: 1,
                explanation: 'Pragmatic senior design concentrates strict hexagonal separation where domain rules and integration churn actually exist.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch04-p1',
                type: 'technical',
                question: 'A Spring Boot service suddenly drops into HikariPool connection timeouts even though database CPU is 15%. What causes and fixes do you investigate?',
                seniorExpectations: 'Identifies long transactions holding connections over HTTP calls, unclosed manual Connections/Streams, N+1 latency inside @Transactional, or mismatched pool sizing vs DB limits.',
                rubricPoints: [
                    'Enable leakDetectionThreshold and inspect active long-running transactions',
                    'Check whether slow external REST/Kafka calls happen inside @Transactional',
                    'Review spring.jpa.open-in-view (OSIV holding connections through HTTP view rendering)',
                    'Use Outbox or split transactional phases so DB connections are held only for DB work'
                ],
                sampleAnswer: 'Low DB CPU plus pool exhaustion usually means threads hold connections while idle-waiting outside PostgreSQL—typically an external REST call inside @Transactional or spring.jpa.open-in-view keeping sessions open during response serialization. I enable Hikari leak detection, disable OSIV, and move network I/O outside transaction boundaries.'
            },
            {
                id: 'ch04-p2',
                type: 'technical',
                question: 'How do you structure a Spring Boot microservice using Clean / Hexagonal Architecture without drowning the team in redundant boilerplate?',
                seniorExpectations: 'Explains inward ports, package-by-feature organization, keeping domain pure, and keeping read queries pragmatic.',
                rubricPoints: [
                    'Organize domain + use cases + port interfaces free of Spring/JPA dependencies',
                    'Keep REST controllers, Kafka listeners, and JPA repositories in outer adapters',
                    'Allow streamlined CQRS read projections to query optimized SQL directly without heavy domain hydration',
                    'Protect boundaries using package visibility and ArchUnit checks'
                ],
                sampleAnswer: 'I isolate write-side business invariants and integration ports in pure Java packages tested with fast JUnit tests, while keeping infrastructure adapters (Spring Web, JPA, Kafka) on the outside. For pure read queries I skip heavyweight domain mapping and return optimized read projections directly.'
            }
        ]
    },
    {
        id: 'ch05-postgresql-sql',
        number: 5,
        topic: 'PostgreSQL & SQL Engineering',
        title: 'MVCC, Isolation Anomalies, Indexing & SKIP LOCKED Queues',
        estimatedMinutes: 45,
        summary: 'Design high-throughput relational schemas and concurrent job workers in PostgreSQL without lost updates, lock contention, or N+1 queries.',
        sections: [
            {
                heading: '5.1 MVCC, Autovacuum & Index Design',
                paragraphs: [
                    'PostgreSQL implements Multi-Version Concurrency Control by keeping old row tuples in heap pages until no active transaction can see them. Heavy updates/deletes combined with long-running transactions prevent autovacuum from reclaiming dead tuples, causing table and index bloat.',
                    'Composite B-Tree index column order follows equality predicates first and range/sort columns second. Covering indexes (INCLUDE columns) enable fast Index-Only Scans when the visibility map marks pages all-visible.'
                ],
                keyTakeaways: [
                    'Inspect EXPLAIN (ANALYZE, BUFFERS) looking for shared read/hit buffers, nested-loop amplification, and filter drops.',
                    'Prevent long-idle transactions (`idle in transaction`) from stalling vacuum across the whole cluster.'
                ]
            },
            {
                heading: '5.2 Isolation Levels & Lost Update Prevention',
                paragraphs: [
                    'Default READ COMMITTED sees a fresh snapshot per SQL statement: two concurrent read-then-write checkouts can read the same balance and overwrite one another (lost update). Fix balance updates via atomic conditional UPDATEs (WHERE balance >= amount), pessimistic SELECT FOR UPDATE, optimistic @Version checks, or REPEATABLE READ with serialization retry.',
                    'For multi-worker relational queues or outbox relays, SELECT ... FOR UPDATE SKIP LOCKED lets concurrent workers claim disjoint pending rows immediately instead of queuing behind row locks.'
                ],
                keyTakeaways: [
                    'Optimistic locking suits low-contention edits; atomic SQL conditions or pessimistic locks guard hot ledger balances.',
                    'Always wrap repeatable-read/serializable transactions in bounded retry handlers on SQLSTATE 40001.'
                ],
                codeExamples: [
                    {
                        title: 'Concurrent Outbox Worker Claim & Idempotent Deduplication (PostgreSQL)',
                        language: 'sql',
                        code: `WITH claimed AS (
    SELECT id
    FROM outbox_events
    WHERE status = 'PENDING'
      AND available_at <= now()
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 50
)
UPDATE outbox_events e
SET status = 'PROCESSING',
    locked_at = now()
FROM claimed
WHERE e.id = claimed.id
RETURNING e.id, e.event_type, e.payload;`,
                        explanation: 'SKIP LOCKED skips rows held by peer workers so multiple Java replicas claim independent batches without head-of-line blocking.'
                    }
                ]
            },
            {
                heading: '5.3 Avoiding JPA / Hibernate Production Traps',
                paragraphs: [
                    'Lazy collection iteration causes classic N+1 query storms, while joining multiple collection bags multiplies Cartesian rows and triggers Hibernate in-memory pagination warnings. Keep @ManyToOne/@OneToOne lazy, fetch explicit projections or bounded @EntityGraph batches, and paginate with keyset/cursor predicates instead of large OFFSET.'
                ],
                keyTakeaways: [
                    'Assert query counts in tests during @DataJpaTest regressions on critical endpoints.',
                    'Use keyset pagination (WHERE id > :cursor ORDER BY id LIMIT :n) for deep tables.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch05-q1',
                question: 'Under PostgreSQL default READ COMMITTED isolation, why can two concurrent check-balance-then-debit transactions double-spend an account?',
                options: [
                    'PostgreSQL ignores WHERE clauses inside transactions.',
                    'Each statement reads a fresh committed snapshot, so both read the pre-debit balance before either commits.',
                    'READ COMMITTED permits dirty uncommitted reads.',
                    'B-Tree indexes disable MVCC visibility checks.'
                ],
                correctIndex: 1,
                explanation: 'Two transactions reading before updating both see the same initial balance unless locked (FOR UPDATE), checked atomically in UPDATE WHERE balance >= amount, or escalated to REPEATABLE READ.'
            },
            {
                id: 'ch05-q2',
                question: 'Why use FOR UPDATE SKIP LOCKED when multiple workers poll a PostgreSQL outbox table?',
                options: [
                    'It bypasses ACID durability for speed.',
                    'Each worker claims available unlocked rows immediately without blocking behind peers.',
                    'It guarantees global strict FIFO across failed transactions.',
                    'It deletes rows without WAL logging.'
                ],
                correctIndex: 1,
                explanation: 'SKIP LOCKED prevents row lock waits between competing polling workers, preserving throughput at scale.'
            },
            {
                id: 'ch05-q3',
                question: 'For the query WHERE tenant_id = ? AND status = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 20, what is the optimal B-Tree index order?',
                options: [
                    '(created_at, status, tenant_id)',
                    '(tenant_id, status, created_at DESC)',
                    '(status, created_at)',
                    'Separate hash indexes on each column'
                ],
                correctIndex: 1,
                explanation: 'Equality predicates (tenant_id, status) narrow the prefix first, then the range/sort column (created_at) resolves cleanly without an external sort.'
            },
            {
                id: 'ch05-q4',
                question: 'What happens if a long-running reporting query stays open in PostgreSQL on a write-heavy database?',
                options: [
                    'Autovacuum accelerates tuple cleanup automatically.',
                    'Dead tuples visible to that old snapshot cannot be vacuumed, causing table bloat and slower scans.',
                    'Connection pools drop all other clients.',
                    'Unique constraints stop enforcing uniqueness.'
                ],
                correctIndex: 1,
                explanation: 'Old transaction horizons block vacuum reclamation of dead tuples.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch05-p1',
                type: 'technical',
                question: 'An endpoint backed by PostgreSQL takes 3 seconds under moderate traffic while returning only 20 rows. How do you diagnose and fix it?',
                seniorExpectations: 'Checks EXPLAIN (ANALYZE, BUFFERS), N+1 Hibernate queries, missing composite/partial index, stale stats/bloat, lock waits, and deep OFFSET pagination.',
                rubricPoints: [
                    'Capture EXPLAIN (ANALYZE, BUFFERS) to compare estimated vs actual rows and buffer reads',
                    'Inspect SQL logs for N+1 queries or unindexed JOIN/WHERE predicates',
                    'Check pg_stat_activity / wait_event for lock contention vs I/O wait',
                    'Switch deep OFFSET pagination to keyset pagination or add targeted composite/partial index'
                ],
                sampleAnswer: 'First I inspect whether latency comes from many small round-trips (Hibernate N+1) or one slow query. For a slow query I run EXPLAIN (ANALYZE, BUFFERS) to spot sequential scans, bad row estimates from stale statistics, or large discarded OFFSET heaps, and fix with a composite/partial index or keyset pagination.'
            },
            {
                id: 'ch05-p2',
                type: 'banking',
                question: 'Compare pessimistic row locking, atomic conditional UPDATE, and optimistic versioning for concurrent account balance updates.',
                seniorExpectations: 'Evaluates hot-row lock waits, retries, simplicity, and ledger immutability.',
                rubricPoints: [
                    'Atomic UPDATE (balance = balance - amount WHERE balance >= amount) avoids read-then-write race without holding application locks',
                    'Optimistic @Version fails under high hot-account contention (excessive retries)',
                    'Pessimistic FOR UPDATE serializes conflicting updates cleanly when multi-row checks span tables (order lock IDs consistently)',
                    'Audit trail prefers append-only ledger rows alongside guarded balance state'
                ],
                sampleAnswer: 'For single-account debits, an atomic conditional UPDATE with RETURNING prevents lost updates cleanly with minimal lock hold. When debits and credits touch multiple rows, SELECT FOR UPDATE in canonical account-ID order prevents deadlocks while maintaining strict consistency, avoiding retry storms from optimistic locking on hot settlement accounts.'
            }
        ]
    },
    {
        id: 'ch06-kafka-event-driven',
        number: 6,
        topic: 'Apache Kafka & Event-Driven Architecture',
        title: 'Partitions, Outbox Pattern, Offset Commits & Non-Blocking Retries',
        estimatedMinutes: 45,
        summary: 'Design replay-safe, ordered, and fault-tolerant event pipelines with Apache Kafka and Spring Kafka across failures and consumer rebalances.',
        sections: [
            {
                heading: '6.1 Ordering, Durability & Partitioning Strategy',
                paragraphs: [
                    'Kafka preserves ordering strictly within a single partition, not across an entire topic. Key messages by aggregate identity such as accountId or orderId so state transitions for one entity land on the same partition, while avoiding skewed hot keys.',
                    'Durability on the producer side pairs acks=all with broker min.insync.replicas>=2 (for replication factor 3) and enable.idempotence=true to prevent broker-level duplicate appends during producer network retries.'
                ],
                keyTakeaways: [
                    'Ordering exists only per partition key; parallelizing consumer threads blindly inside one partition breaks ordering.',
                    'Pair acks=all with idempotent producers to prevent silent message loss or duplicates.'
                ]
            },
            {
                heading: '6.2 Transactional Outbox & Consumer Commit Boundaries',
                paragraphs: [
                    'Calling repository.save() and kafkaTemplate.send() directly introduces a dual-write hazard: a crash or broker timeout after DB commit leaves no event published, while committing DB after Kafka send can publish ghost events that rolled back.',
                    'The Transactional Outbox writes business state and an outbox row in the same ACID database commit. On the consumer side, durable processing must commit database effects (with an idempotency table or natural unique constraint) before committing the Kafka consumer offset—giving reliable at-least-once recovery without silent skips.'
                ],
                keyTakeaways: [
                    'Never commit Kafka offset before persisting the consumer side effect.',
                    'Always make consumers idempotent via deduplication keys because crash before offset commit replays records.'
                ],
                codeExamples: [
                    {
                        title: 'Idempotent Spring Kafka Consumer Skeleton with Explicit Ack Order',
                        language: 'java',
                        code: `import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.support.Acknowledgment;
import org.springframework.stereotype.Component;

@Component
public class TransferEventConsumer {
    private final IdempotentTransferService service;

    public TransferEventConsumer(IdempotentTransferService service) {
        this.service = service;
    }

    @KafkaListener(topics = "transfer.events", groupId = "ledger-posting")
    public void onEvent(TransferEvent event, Acknowledgment ack) {
        service.applyOnceInTransaction(event);
        ack.acknowledge();
    }
}`,
                        explanation: 'applyOnceInTransaction commits the deduplication record and ledger state atomically in PostgreSQL; only if the DB commit succeeds does ack.acknowledge() advance the consumer offset.'
                    }
                ]
            },
            {
                heading: '6.3 Rebalances, Backpressure & Non-Blocking Retries',
                paragraphs: [
                    'Blocking a consumer poll loop on slow external APIs triggers max.poll.interval.ms expiration and repeated consumer-group rebalance storms. Use CooperativeStickyAssignor to minimize partition movement, bound per-record work, and route transient failures to tiered non-blocking retry topics and a Dead Letter Topic (DLT) for inspection/replay.'
                ],
                keyTakeaways: [
                    'Keep partition processing bounded; route poison pills to DLT instead of stalling the whole partition forever.',
                    'Distinguish transient network failures (retry with backoff) from schema/validation errors (direct to DLT).'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch06-q1',
                question: 'Why does writing to PostgreSQL and publishing directly to Kafka inside a service method fail under partial crashes?',
                options: [
                    'Kafka does not support JSON payloads.',
                    'Dual writes across two independent stores lack atomic commit: one can succeed while the other fails or rolls back.',
                    'Spring Boot refuses to open Kafka producers inside @Service.',
                    'PostgreSQL locks Kafka partitions automatically.'
                ],
                correctIndex: 1,
                explanation: 'Two separate network resources cannot share one local ACID transaction; Transactional Outbox removes dual-write divergence.'
            },
            {
                id: 'ch06-q2',
                question: 'In a Kafka consumer persisting state to PostgreSQL, which commit order prevents silent data loss on pod crash?',
                options: [
                    'Commit Kafka offset first, then write to PostgreSQL.',
                    'Commit the PostgreSQL transaction (with idempotency key) first, then acknowledge/commit the Kafka offset.',
                    'Enable auto-commit every 100 ms.',
                    'Reset consumer offset to latest on startup.'
                ],
                correctIndex: 1,
                explanation: 'Committing DB state first ensures crashes trigger safe replay (at-least-once + idempotency) rather than permanently skipping unprocessed events.'
            },
            {
                id: 'ch06-q3',
                question: 'What is a primary danger of retrying a failing HTTP call synchronously inside @KafkaListener for 10 minutes?',
                options: [
                    'Kafka deletes the topic immediately.',
                    'Exceeding max.poll.interval.ms evicts the consumer, causing continuous group rebalances and duplicate processing.',
                    'Broker partitions merge into one.',
                    'Producer acks=all switches to acks=0.'
                ],
                correctIndex: 1,
                explanation: 'Stalling poll() past max.poll.interval.ms triggers consumer group rebalance loops.'
            },
            {
                id: 'ch06-q4',
                question: 'What ordering guarantee does Apache Kafka provide natively?',
                options: [
                    'Strict global ordering across all partitions and topics.',
                    'Strict offset ordering strictly within each single partition.',
                    'No ordering guarantees at all.',
                    'Alphabetical ordering by message key.'
                ],
                correctIndex: 1,
                explanation: 'Related events requiring ordered state transitions must share the same partition key.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch06-p1',
                type: 'system-design',
                question: 'Explain the end-to-end Transactional Outbox pipeline from service write to idempotent downstream consumer, including what still breaks if not careful.',
                seniorExpectations: 'Covers ACID outbox write, relay/CDC crash duplicates, consumer idempotency, offset commit order, DLT, and out-of-order edge cases.',
                rubricPoints: [
                    'Entity update + outbox insert execute in one DB commit',
                    'Outbox relay or Debezium CDC emits at-least-once (duplicate publishes can happen on crash)',
                    'Consumer enforces idempotent handling via unique event_id constraint before committing offset',
                    'Explains poison-pill DLT strategy and non-transactional external webhook limitations'
                ],
                sampleAnswer: 'The producer stores business changes and an outbox event row in the same database commit. An async relay or CDC reader publishes pending rows to Kafka at-least-once—if the relay crashes after broker ack before marking SENT, it replays. Consumers therefore insert event_id ON CONFLICT DO NOTHING atomically with state changes before advancing Kafka offsets.'
            },
            {
                id: 'ch06-p2',
                type: 'technical',
                question: 'How do you handle poison-pill messages in Kafka without either losing events or freezing an entire partition?',
                seniorExpectations: 'Separates deserialization/validation errors from transient outages, uses non-blocking retry topics + DLT, alerting, and replay tooling.',
                rubricPoints: [
                    'Catch ErrorHandlingDeserializer errors cleanly so bad JSON does not spin forever',
                    'Route permanent validation errors directly to a Dead Letter Topic (DLT)',
                    'Use tiered backoff retry topics for transient failures when strict global partition halt is unacceptable',
                    'Preserve original headers (offset, exception, correlationId) for replay after fix'
                ],
                sampleAnswer: 'First distinguish transient downstream timeouts from malformed payloads via ErrorHandlingDeserializer and exception classification. Permanent failures go directly to a DLT with original key/headers/stack metadata and alerts, while transient faults move to non-blocking delayed retry topics if per-key blocking is not strictly required.'
            }
        ]
    },
    {
        id: 'ch07-system-design',
        number: 7,
        topic: 'Distributed Systems & System Design',
        title: 'Resilience Patterns, Caching, Sagas & Senior System Design Framework',
        estimatedMinutes: 50,
        summary: 'Structure 45-minute Senior System Design interviews around clear boundaries, failure modes, capacity math, Sagas, and observability.',
        sections: [
            {
                heading: '7.1 Structured 45-Minute System Design Method',
                paragraphs: [
                    'Begin by clarifying functional scope, consistency expectations, and approximate scale (reads/writes per second, payload sizes, latency SLOs, retention). Define the external API contract and idempotency semantics before drawing boxes.',
                    'Walk through high-level components, storage schema and partitioning, asynchronous workflows, failure recovery paths, and observability metrics—explicitly defending why simpler primitives win over premature distributed complexity.'
                ],
                keyTakeaways: [
                    'Spend 5 minutes scoping invariants and failure costs instead of over-building imaginary web-scale.',
                    'Address single points of failure, backpressure, retries with jitter, and schema evolution unprompted.'
                ]
            },
            {
                heading: '7.2 Resilience Primitives: Timeouts, Jitter, Circuit Breakers & Fencing',
                paragraphs: [
                    'Never call external dependencies with infinite timeouts. Layer connect timeout, read timeout, bounded retries with exponential backoff + jitter (preventing thundering-herd retry storms), circuit breakers (fail fast while downstream recovers), and bulkheads (isolating slow callers).',
                    'Distributed leases alone cannot guarantee safety during arbitrary JVM GC pauses: pair distributed locks with monotonically increasing fencing tokens checked by the storage server to reject stale writers.'
                ],
                keyTakeaways: [
                    'Exponential backoff without jitter synchronizes retries across failing pods—always add jitter.',
                    'Only retry idempotent requests or include an explicit Idempotency-Key.'
                ],
                codeExamples: [
                    {
                        title: 'Thread-Safe Minimal Circuit Breaker State Machine (Pure Java)',
                        language: 'java',
                        code: `import java.time.Clock;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

public final class SimpleCircuitBreaker {
    public enum State { CLOSED, OPEN, HALF_OPEN }

    private final int failureThreshold;
    private final long openWindowMillis;
    private final Clock clock;
    private final AtomicReference<State> state = new AtomicReference<>(State.CLOSED);
    private final AtomicInteger failures = new AtomicInteger(0);
    private volatile long openedAtMillis;

    public SimpleCircuitBreaker(int failureThreshold, long openWindowMillis, Clock clock) {
        this.failureThreshold = failureThreshold;
        this.openWindowMillis = openWindowMillis;
        this.clock = clock;
    }

    public boolean allowRequest() {
        if (state.get() == State.OPEN) {
            if (clock.millis() - openedAtMillis >= openWindowMillis && state.compareAndSet(State.OPEN, State.HALF_OPEN)) {
                return true;
            }
            return false;
        }
        return true;
    }

    public void recordSuccess() {
        failures.set(0);
        state.set(State.CLOSED);
    }

    public void recordFailure() {
        if (failures.incrementAndGet() >= failureThreshold) {
            openedAtMillis = clock.millis();
            state.set(State.OPEN);
        }
    }
}`,
                        explanation: 'Transitions cleanly from OPEN to a single probe HALF_OPEN via compareAndSet after the cooldown window, protecting struggling downstreams.'
                    }
                ]
            },
            {
                heading: '7.3 Multi-Layer Caching & Saga Coordination',
                paragraphs: [
                    'Cache-aside speeds reads dramatically at the cost of staleness windows. Guard against cache stampedes (singleflight request coalescing / jittered TTLs) and null-caching/bloom filters for missing-key floods. Never trust stale caches for financial authorization balances.',
                    'Distributed multi-service workflows avoid brittle 2PC locks by using Sagas: choreography (events) suits small 2–3 step flows, whereas orchestration clarifies complex branching, timeouts, and compensating actions in one state machine.'
                ],
                keyTakeaways: [
                    'Compensating actions in a Saga must themselves be idempotent and retryable.',
                    'Use correlation/trace IDs end-to-end across HTTP, Kafka headers, and logs.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch07-q1',
                question: 'Why add randomized jitter to exponential backoff retries in distributed clients?',
                options: [
                    'Jitter encrypts the retry payload.',
                    'Without jitter, synchronized clients wake up and strike the recovering service simultaneously (thundering herd).',
                    'TCP drops packets without jitter.',
                    'Jitter converts at-least-once delivery into exactly-once delivery.'
                ],
                correctIndex: 1,
                explanation: 'Full or decorrelated jitter spreads retries smoothly over time so a recovering service does not collapse again.'
            },
            {
                id: 'ch07-q2',
                question: 'How does a fencing token prevent split-brain corruption when using a distributed lock?',
                options: [
                    'It pings NTP servers before every write.',
                    'The lock service issues a monotonically increasing token; storage rejects any write carrying an older token than already seen.',
                    'It freezes JVM garbage collection during the lock.',
                    'It encrypts the Redis key.'
                ],
                correctIndex: 1,
                explanation: 'If Process A pauses during GC past lease expiry and Process B acquires token 34, storage rejects Process A late write carrying token 33.'
            },
            {
                id: 'ch07-q3',
                question: 'When should a team prefer Saga orchestration over event choreography?',
                options: [
                    'When there are only two loosely coupled analytics subscribers.',
                    'When multi-step workflows need explicit timeout tracking, conditional compensation, and central visibility.',
                    'Whenever two microservices share a database.',
                    'When latency must be under 1 millisecond across continents.'
                ],
                correctIndex: 1,
                explanation: 'Complex branching and timed compensations quickly become untraceable in pure choreography.'
            },
            {
                id: 'ch07-q4',
                question: 'What protects Redis from collapsing when thousands of concurrent requests hit an expired hot key simultaneously?',
                options: [
                    'Removing all TTL values.',
                    'Singleflight request coalescing per key or background soft-TTL refresh before hard expiry.',
                    'Increasing HikariCP pool size.',
                    'Disabling connection timeouts.'
                ],
                correctIndex: 1,
                explanation: 'Request coalescing lets one request recompute and repopulate while peers await or read slightly stale soft-TTL state.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch07-p1',
                type: 'system-design',
                question: 'Design a resilient Webhook / Notification Delivery Platform supporting at-least-once delivery, rate-limited slow receivers, and replayable failures.',
                seniorExpectations: 'Covers ingestion API + outbox, partition/queue isolation per tenant (noisy neighbor), circuit breaker / exponential backoff+jitter, signed payloads + idempotency header, and DLQ replay.',
                rubricPoints: [
                    'Separates fast ingestion persistence from async delivery workers via queues/outbox',
                    'Protects healthy customers via per-tenant rate limits / isolated queues (bulkhead)',
                    'Implements exponential backoff with jitter + per-endpoint circuit breaker',
                    'Signs outgoing webhooks (HMAC) and attaches stable delivery ID for receiver idempotency + DLT replay'
                ],
                sampleAnswer: 'Clients submit events to an ingestion endpoint persisting the event and outbox record transactionally. Dispatchers partition deliveries by destination tenant so one slow endpoint cannot starve others, enforce connect/read timeouts, compute HMAC signatures + unique event IDs, apply backoff with jitter plus circuit breakers on failing endpoints, and park exhausted events in DLT for inspection and replay.'
            },
            {
                id: 'ch07-p2',
                type: 'system-design',
                question: 'Design an Event-Driven Rules Evaluation Service that evaluates configurable fraud/compliance rules with low tail latency and safe live rule updates.',
                seniorExpectations: 'Covers immutable versioned rule snapshots, in-memory compilation/caching with event-driven invalidation, fallback/observability, and shadow evaluation for new rules.',
                rubricPoints: [
                    'Models immutable versioned rule sets so updates never corrupt in-flight evaluations',
                    'Caches compiled rules in-memory / Redis and refreshes via change events + periodic reconciliation TTL',
                    'Records matched rule version & inputs to immutable audit stream for regulatory traceability',
                    'Supports shadow/dry-run mode before enabling blocking rules in production'
                ],
                sampleAnswer: 'Keep rule evaluations deterministic on an immutable snapshot per request: store rule definitions in PostgreSQL, broadcast version updates over Kafka to refresh local in-memory compiled ASTs with a safety refresh TTL, evaluate rules sequentially or in priority DAG order under strict budgets, and write the evaluated decision plus exact ruleVersion to an outbox audit log.'
            }
        ]
    },
    {
        id: 'ch08-banking-architecture',
        number: 8,
        topic: 'Banking & Financial Systems Architecture',
        title: 'Double-Entry Ledger, Payment Idempotency, ISO 20022 & Reconciliation',
        estimatedMinutes: 50,
        summary: 'Apply core financial engineering invariants: immutable double-entry accounting, two-phase hold/capture, FX precision, payment rails, and reconciliation.',
        sections: [
            {
                heading: '8.1 Double-Entry Bookkeeping & Money Precision Invariants',
                paragraphs: [
                    'Financial systems never mutate money balances destructively without an immutable accounting trail. Under double-entry bookkeeping, every transaction emits balanced debit and credit postings in a journal whose sum across accounts equals zero—making discrepancies mathematically detectable.',
                    'Never use binary floating-point (float/double) for monetary amounts. Represent money using exact BigDecimal paired with ISO 4217 currency code (or integer minor units + explicit rounding policy, e.g., HALF_EVEN / currency-scale rules).'
                ],
                keyTakeaways: [
                    'Every value movement leaves immutable balanced debit/credit entries; corrections issue reversing entries, never DELETE.',
                    'Separate available balance (cash minus active holds) from settled ledger balance.'
                ],
                codeExamples: [
                    {
                        title: 'Invariant-Checked Balanced Double-Entry Journal Posting (Java)',
                        language: 'java',
                        code: `import java.math.BigDecimal;
import java.util.List;

public record PostingLine(String accountId, BigDecimal signedMinorUnits, String currency) {}

public final class LedgerValidator {
    public static void assertBalanced(List<PostingLine> lines) {
        if (lines == null || lines.size() < 2) {
            throw new IllegalArgumentException("At least two balanced postings required");
        }
        String currency = lines.getFirst().currency();
        BigDecimal net = BigDecimal.ZERO;
        for (PostingLine line : lines) {
            if (!currency.equals(line.currency())) {
                throw new IllegalArgumentException("Cross-currency legs must route through FX clearing accounts");
            }
            if (line.signedMinorUnits().signum() == 0) {
                throw new IllegalArgumentException("Zero-value posting line prohibited");
            }
            net = net.add(line.signedMinorUnits());
        }
        if (net.signum() != 0) {
            throw new IllegalStateException("Unbalanced journal entry: net=" + net);
        }
    }
}`,
                        explanation: 'Rejects cross-currency imbalances at the domain boundary by enforcing zero net postings per currency and routing FX conversions through explicit clearing accounts.'
                    }
                ]
            },
            {
                heading: '8.2 Two-Phase Authorization (Hold / Capture) & Idempotency',
                paragraphs: [
                    'Card authorizations and multi-step payouts rarely settle instantly: first reserve funds with an immutable HOLD entry (reducing available balance), then later execute CAPTURE (settling the final amount and releasing excess hold) or VOID/EXPIRE.',
                    'Client-supplied Idempotency-Key values must be stored in a unique database index tied to the authenticated caller AND a cryptographic hash of the request parameters: replaying the same key with altered destination or amount must return HTTP 422/409 rather than silently executing or returning the first receipt.'
                ],
                keyTakeaways: [
                    'Verify both the idempotency key AND payload digest match on retry.',
                    'Handle partial captures, reversed charges, and late settlements explicitly in the state machine.'
                ]
            },
            {
                heading: '8.3 Banking Rails (SEPA, SWIFT / ISO 20022) & Daily Reconciliation',
                paragraphs: [
                    'Modern European bank and payment corridors communicate via XML ISO 20022 messages (such as pacs.008 payment clearing and camt.053/054 statements). External clearing banks operate asynchronously with cut-off windows, scheme rejections, and occasional duplicate webhooks.',
                    'Never assume your internal ledger matches external bank settlement unconditionally: run automated daily/continuous reconciliation comparing internal pending settlements against external camt statements, flagging missing, mismatched, or late items into an exception workflow.'
                ],
                keyTakeaways: [
                    'Treat internal state machines cleanly: INITIATED -> AUTHORIZED -> SUBMITTED_TO_RAIL -> SETTLED / FAILED / REVERSED.',
                    'Reconciliation detects silent partial failures that unit tests cannot catch.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch08-q1',
                question: 'Why must a client replay of the same Idempotency-Key with a DIFFERENT payment amount or destination account be rejected?',
                options: [
                    'UUIDs expire after 10 seconds.',
                    'Returning the original success response would trick the client into thinking the new transfer succeeded (or execute twice), masking bugs or tampering.',
                    'HTTP POST forbids response bodies on 200 OK.',
                    'PostgreSQL unique constraints ignore JSON columns.'
                ],
                correctIndex: 1,
                explanation: 'Binding an Idempotency-Key to the request hash prevents silent misrouting when clients reuse keys mistakenly.'
            },
            {
                id: 'ch08-q2',
                question: 'How is an accidental duplicate transfer fixed safely in an audited double-entry financial ledger?',
                options: [
                    'Run SQL DELETE on the erroneous journal rows.',
                    'Append a compensating reversal journal entry referencing the original transaction ID.',
                    'Update the timestamp to yesterday.',
                    'Subtract directly from Redis cache only.'
                ],
                correctIndex: 1,
                explanation: 'Audited financial ledgers are strictly append-only; reversals preserve complete forensic history.'
            },
            {
                id: 'ch08-q3',
                question: 'Why represent balances with BigDecimal or integer minor units instead of Java double?',
                options: [
                    'double lacks arithmetic operators.',
                    'IEEE 754 binary floating-point cannot represent decimal fractions like 0.10 exactly, introducing rounding drift.',
                    'double triggers JVM carrier thread pinning.',
                    'BigDecimal compresses JSON automatically.'
                ],
                correctIndex: 1,
                explanation: 'Binary floats accumulate representation errors (e.g., 0.1 + 0.2 != 0.3) unacceptable in accounting.'
            },
            {
                id: 'ch08-q4',
                question: 'What is the purpose of continuous / daily reconciliation in banking integrations?',
                options: [
                    'Compiling Java bytecode ahead of time.',
                    'Verifying that internal ledger settlements match external bank statements and surfacing missing, duplicate, or amount-mismatched settlements.',
                    'Encrypting TLS certificates.',
                    'Sharding Kafka consumer groups.'
                ],
                correctIndex: 1,
                explanation: 'External banking rails fail asynchronously or emit delayed settlement files; reconciliation is the financial safety net.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch08-p1',
                type: 'banking',
                question: 'Design an idempotent international transfer / payout service integrating with an unreliable external core banking partner.',
                seniorExpectations: 'Addresses client idempotency key + request digest, available balance hold in DB, outbox dispatch, timeout unknown-outcome ambiguity, status polling/webhooks, and reconciliation.',
                rubricPoints: [
                    'Stores Idempotency-Key + payload hash + initial transfer state + HOLD ledger entry atomically in DB',
                    'Handles network timeout to external bank cleanly as UNKNOWN/PENDING rather than blindly reversing funds',
                    'Queries external status endpoint or awaits settlement callback before moving from HELD to SETTLED or REVERSED',
                    'Maintains immutable double-entry postings and reconciles against external settlement reports'
                ],
                sampleAnswer: 'Accept POST /transfers with an Idempotency-Key bound to callerId and request digest. In one ACID transaction, assert idempotency, debit available balance via a HOLD journal, and insert an outbox command. On HTTP timeout to the external bank, never assume failure—keep the transfer PENDING_CONFIRMATION and resolve asynchronously via status polling, webhook reconciliation, and daily camt statement matching before releasing or finalizing the hold.'
            },
            {
                id: 'ch08-p2',
                type: 'banking',
                question: 'How would you implement deterministic multi-leg currency rounding and fee splitting so zero minor units vanish during splits?',
                seniorExpectations: 'Explains BigDecimal scale rules, currency minor-unit lookup, deterministic remainder allocation (largest remainder / explicit rounding bucket account), and audit balance check.',
                rubricPoints: [
                    'Never use float/double; map currency ISO minor units explicitly (JPY=0, EUR=2)',
                    'Apply documented rounding mode per business rule',
                    'Allocate remaining cents deterministically or post rounding variance to an explicit rounding clearing account',
                    'Validate sum of split legs + rounding leg == original total before committing'
                ],
                sampleAnswer: 'Use BigDecimal with currency-aware scale and HALF_EVEN or domain rounding rules. Compute N-1 legs or floored allocations first and track the exact difference against total; either assign the remainder penny deterministically (e.g., first beneficiary or largest remainder) or book rounding dust to a dedicated system rounding account so the journal always sums to zero.'
            }
        ]
    },
    {
        id: 'ch09-application-security',
        number: 9,
        topic: 'Application Security',
        title: 'OAuth 2.1, BOLA/IDOR Defense, SSRF, mTLS, PSD2 SCA & PII Logging',
        estimatedMinutes: 45,
        summary: 'Harden enterprise and financial Java APIs against OWASP API Top 10 risks, broken object authorization, SSRF, injection, and sensitive log leaks.',
        sections: [
            {
                heading: '9.1 Authentication vs Object-Level Authorization (BOLA / IDOR)',
                paragraphs: [
                    'Broken Object Level Authorization (OWASP API1) is consistently the highest-impact vulnerability in financial APIs: verifying a valid JWT proves WHO the user is, not whether that caller owns accountId 98765.',
                    'Enforce ownership checks inside application/use-case authorization logic (for example, resolving accountId scoped by authenticated tenant/principal ID in SQL) rather than trusting client-supplied IDs or role annotations alone.'
                ],
                keyTakeaways: [
                    'Verify JWT signature, exp/nbf, exact iss and aud claims, and reject unsecured alg=none tokens via vetted libraries.',
                    'Bind every domain resource query to the authenticated principal/tenant scope.'
                ]
            },
            {
                heading: '9.2 SSRF, Injection, Deserialization & Service-to-Service mTLS',
                paragraphs: [
                    'When services fetch webhook URLs or remote metadata, validate HTTPS scheme, forbid credentials in URLs, disable open redirects (or re-validate redirect targets), resolve DNS explicitly, and block loopback, link-local, and RFC 1918 private subnets before connecting.',
                    'Across internal banking microservices, enforce mutual TLS (mTLS) alongside short-lived service tokens, use strict parameterized queries, avoid native Java ObjectInputStream deserialization, and enforce strict JSON schema / type whitelists.'
                ],
                keyTakeaways: [
                    'Never deserialize untrusted bytes with Java ObjectInputStream.',
                    'Defense in depth for webhooks: strict scheme + public IP check at connection socket + egress proxy allowlist.'
                ],
                codeExamples: [
                    {
                        title: 'Safe Log Masking Utility for Structured Financial Logging',
                        language: 'java',
                        code: `public final class LogSanitizer {
    private LogSanitizer() {}

    public static String maskIban(String iban) {
        if (iban == null || iban.length() < 8) return "***";
        return iban.substring(0, 4) + "****" + iban.substring(iban.length() - 4);
    }

    public static String stripControlChars(String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[\\r\\n\\t]", " ");
    }
}`,
                        explanation: 'Redacts sensitive account identifiers before structured logging and strips CR/LF characters to prevent log forging attacks.'
                    }
                ]
            },
            {
                heading: '9.3 Regulated Compliance: PSD2 SCA, Audit Trails & PII Hygiene',
                paragraphs: [
                    'Under European PSD2 rules, initiating payments or viewing sensitive account history generally requires Strong Customer Authentication (two independent factors across knowledge, possession, inherence) bound dynamically to exact payment amount and payee.',
                    'Financial microservices must never log bearer tokens, session cookies, full PAN/CVV, or unmasked tax/national IDs. Record immutable security audit events (who acted, correlationId, action, targetId, decision) separately from debug logs.'
                ],
                keyTakeaways: [
                    'Redact PII at serialization/logging appenders centrally, not just by developer memory.',
                    'Separate security/compliance audit streams from ephemeral application debug logs.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch09-q1',
                question: 'A caller with a valid User role JWT changes ?accountId=101 to ?accountId=102 on GET /api/v1/statements and downloads another customer statement. Which vulnerability is this?',
                options: [
                    'Cross-Site Request Forgery (CSRF)',
                    'Broken Object Level Authorization (BOLA / IDOR)',
                    'SQL Truncation Attack',
                    'Clickjacking'
                ],
                correctIndex: 1,
                explanation: 'Authentication and role checks passed, but object ownership against the authenticated user was never verified.'
            },
            {
                id: 'ch09-q2',
                question: 'What is mandatory when fetching user-supplied callback or integration URLs to mitigate Server-Side Request Forgery (SSRF)?',
                options: [
                    'Use String.contains("http") check only.',
                    'Restrict to HTTPS, disable or re-validate redirects, resolve DNS carefully, and block loopback/private/link-local IP ranges.',
                    'Enable Java ObjectInputStream compression.',
                    'Send the outgoing request directly without checking the destination host or protocol.'
                ],
                correctIndex: 1,
                explanation: 'Unrestricted fetches and automatic HTTP redirects let attackers probe cloud metadata services or internal clusters.'
            },
            {
                id: 'ch09-q3',
                question: 'Why must JWT validation explicitly assert expected issuer (iss), audience (aud), and allowed signing algorithms?',
                options: [
                    'Without those checks, tokens issued for another service or forged via algorithm-confusion vulnerabilities may be accepted.',
                    'Checking aud doubles token expiration time.',
                    'JWT signatures cover only header fields.',
                    'OAuth 2.1 requires symmetric keys only.'
                ],
                correctIndex: 0,
                explanation: 'Validating only signature or skipping aud/iss/alg checks opens cross-service replay and key-confusion bugs.'
            },
            {
                id: 'ch09-q4',
                question: 'In a payment service, what does Dynamic Linking under PSD2 Strong Customer Authentication require?',
                options: [
                    'Storing passwords in LocalStorage.',
                    'The authentication code is cryptographically bound to the specific payment amount and recipient.',
                    'Opening Redis without authentication inside the cluster.',
                    'Disabling HTTPS on internal healthchecks.'
                ],
                correctIndex: 1,
                explanation: 'Dynamic linking prevents attackers from tampering with transfer destination or amount during approval.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch09-p1',
                type: 'security',
                question: 'Walk through how you conduct a pragmatic security review and threat model for a new payment initiation microservice.',
                seniorExpectations: 'Covers STRIDE/trust boundaries, AuthN+BOLA, idempotency tampering, secret/PII hygiene, mTLS, SSRF on callbacks, and automated CI security gates.',
                rubricPoints: [
                    'Identifies trust boundaries (public gateway -> internal services -> DB/external banks)',
                    'Enforces JWT validation + strict object-level ownership (BOLA) + dynamic SCA binding for payments',
                    'Protects secrets in vault/KMS, masks PII in logs, and uses parameterized SQL',
                    'Hardens outbound webhooks (SSRF) and adds SAST/dependency CVE scanning in CI'
                ],
                sampleAnswer: 'I map data flows and trust boundaries first: edge authentication (OAuth 2.1/JWT with iss+aud checks) followed by per-resource ownership checks in the application layer against BOLA. Database access uses least-privilege roles and parameterized SQL, secrets come from cloud KMS/Vault with mTLS internally, webhooks enforce strict egress allowlists against SSRF, PII masks automatically in log encoders, and dependency/SAST scans gate CI merges.'
            },
            {
                id: 'ch09-p2',
                type: 'security',
                question: 'How would you safely support merchant-configured webhook URLs in Java without exposing internal Kubernetes or cloud metadata endpoints?',
                seniorExpectations: 'Addresses scheme allowlist, DNS pinning/rebinding defense, blocking private/link-local CIDRs, disabling redirects, and egress proxy isolation.',
                rubricPoints: [
                    'Allow only HTTPS URLs without embedded credentials',
                    'Perform DNS resolution and verify every resolved IPv4/IPv6 address is public global unicast',
                    'Disable automatic HTTP redirects (or re-run full validation on every hop)',
                    'Isolate egress workers inside a dedicated network namespace blocking cluster/metadata CIDRs at network policy level'
                ],
                sampleAnswer: 'Defense in depth in both application code and infrastructure: validate HTTPS with no userinfo, disable redirects, resolve DNS once inside a custom socket/DnsResolver verifying all IPs against non-public/link-local/metadata blocklists (preventing DNS rebinding), and enforce Kubernetes NetworkPolicies blocking egress to RFC1918 and cloud metadata ranges from webhook worker pods.'
            }
        ]
    },
    {
        id: 'ch10-cloud-k8s-delivery',
        number: 10,
        topic: 'Cloud, Kubernetes & Delivery',
        title: 'Container Sizing, Graceful Shutdown, Zero-Downtime Migrations & Test Strategy',
        estimatedMinutes: 45,
        summary: 'Run reliable JVM workloads on Kubernetes/AWS with zero-downtime rolling updates, expand-contract DB migrations, Testcontainers, and CI quality gates.',
        sections: [
            {
                heading: '10.1 JVM Containers, Probes & Graceful Shutdown',
                paragraphs: [
                    'Containerized Java services use cgroup memory awareness automatically on modern JDKs: set container memory requests equal to limits for predictable Guaranteed QoS on critical workloads, cap heap with -XX:MaxRAMPercentage=70.0, and avoid CPU throttling spikes caused by overly tight CPU limits when JIT or GC threads burst.',
                    'During rolling restarts, Kubernetes updates Endpoints asynchronously while sending SIGTERM. Configure a short preStop sleep (or readiness fail + wait) alongside server.shutdown=graceful so Envoy/Ingress drains live connections before Spring closes HikariCP and Kafka consumers.'
                ],
                keyTakeaways: [
                    'Startup probes protect slow JVM warmups; readiness probes control traffic routing (avoid putting external downstream outages on liveness probes, or Kubernetes restarts healthy pods endlessly).',
                    'Ensure graceful shutdown drains active HTTP and Kafka commits before exit.'
                ]
            },
            {
                heading: '10.2 Zero-Downtime Schema Migrations (Expand & Contract)',
                paragraphs: [
                    'During rolling deployments, version N and version N+1 run simultaneously against the same database. Breaking DDL changes—dropping a column, renaming a field, or adding a non-nullable column without defaults—crash live N pods immediately.',
                    'Use Expand-and-Contract across separate releases: (1) add new nullable column/table and dual-write, (2) backfill historical rows in throttled batches, (3) cut reads over to the new column, and (4) drop the legacy column only after all N pods are gone.'
                ],
                keyTakeaways: [
                    'Avoid full-table locks in PostgreSQL migrations (use CREATE INDEX CONCURRENTLY and lock_timeout guards).',
                    'Maintain backward-compatible REST/Kafka schemas (Tolerant Reader, optional fields first).'
                ],
                codeExamples: [
                    {
                        title: 'Hardened Multi-Stage Java Runtime Container Guidelines (YAML / Dockerfile)',
                        language: 'dockerfile',
                        code: `FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
COPY target/service.jar app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=70.0", "-XX:+ExitOnOutOfMemoryError", "-jar", "app.jar"]`,
                        explanation: 'Runs as a non-root user, respects container cgroup memory via MaxRAMPercentage, and exits fast on fatal OOM so Kubernetes replaces unhealthy pods cleanly.'
                    }
                ]
            },
            {
                heading: '10.3 Risk-Based Automated Testing Pyramid & CI Gates',
                paragraphs: [
                    'Fast pure-Java JUnit 5 unit tests prove domain invariants in milliseconds. Realistic Testcontainers integration tests verify real PostgreSQL SQL constraints, Flyway/Liquibase migrations, and Kafka serialization contracts instead of trusting H2 in-memory approximations.',
                    'Add contract checks (OpenAPI/JSON Schema) between producers and consumers, keep CI deterministic with pinned dependency locks and SAST checks, and protect production rollouts via PodDisruptionBudgets and staged canary checks.'
                ],
                keyTakeaways: [
                    'Never substitute H2 for PostgreSQL when queries rely on SKIP LOCKED, JSONB, partial indexes, or MVCC semantics.',
                    'Tie CI gates to fast feedback loops: unit tests < 10s, Testcontainers suite in PR CI, canary + alerts post-deploy.'
                ]
            }
        ],
        quiz: [
            {
                id: 'ch10-q1',
                question: 'Why is including a downstream third-party database health check inside a Kubernetes LIVENESS probe an anti-pattern?',
                options: [
                    'Liveness probes cannot use HTTP.',
                    'If the DB blips briefly, Kubernetes restarts every healthy application pod simultaneously, turning a short blip into a cold-start outage storm.',
                    'Readiness probes ignore HTTP 503.',
                    'Liveness probes disable TLS termination.'
                ],
                correctIndex: 1,
                explanation: 'Restarting pods cannot fix an external dependency outage; use readiness to stop routing traffic while keeping liveness focused on process deadlock/hang.'
            },
            {
                id: 'ch10-q2',
                question: 'During a rolling upgrade where v1 and v2 share one PostgreSQL database, how do you safely rename column full_name to display_name?',
                options: [
                    'Execute ALTER TABLE users RENAME COLUMN in v2 startup migration.',
                    'Expand-and-contract: add display_name, dual-write + backfill in v2, switch readers in v3, drop full_name in v4 after v1 retires.',
                    'Shut down all v1 pods manually before migrating.',
                    'Rename it only inside JPA @Column annotation.'
                ],
                correctIndex: 1,
                explanation: 'Direct rename breaks running v1 pods immediately; multi-phase expand-and-contract preserves backward compatibility.'
            },
            {
                id: 'ch10-q3',
                question: 'Why prefer Testcontainers with real PostgreSQL over H2 in-memory DB in backend integration suites?',
                options: [
                    'H2 cannot execute SELECT statements.',
                    'PostgreSQL-specific SQL (ON CONFLICT, SKIP LOCKED, MVCC, partial indexes, Flyway DDL) behaves subtly differently in H2.',
                    'Testcontainers requires no Docker daemon.',
                    'H2 consumes more RAM than JVM.'
                ],
                correctIndex: 1,
                explanation: 'Testing against the real database engine eliminates false confidence and silent SQL dialect mismatches.'
            },
            {
                id: 'ch10-q4',
                question: 'Why pair -XX:+ExitOnOutOfMemoryError with Kubernetes probes for JVM services?',
                options: [
                    'It doubles maximum heap automatically.',
                    'A JVM limping after OOM may fail requests while staying alive on minimal threads; crashing immediately triggers clean pod replacement.',
                    'It disables GC logging.',
                    'It pauses SIGTERM indefinitely.'
                ],
                correctIndex: 1,
                explanation: 'Post-OOM JVMs frequently enter zombie states; deterministic exit lets Kubernetes reschedule cleanly and alerts engineers.'
            }
        ],
        interviewPrompts: [
            {
                id: 'ch10-p1',
                type: 'technical',
                question: 'During every Kubernetes deployment, 1 percent of API requests return HTTP 502 Bad Gateway. What happens during pod termination and how do you eliminate the 502s?',
                seniorExpectations: 'Explains race between SIGTERM and Endpoints propagation, graceful shutdown, preStop delay, keep-alive connection draining, and PodDisruptionBudget.',
                rubricPoints: [
                    'Identifies Endpoints removal race: ingress continues sending packets briefly after SIGTERM starts',
                    'Adds preStop sleep (5-15s) while readiness fails so load balancers deregister the pod first',
                    'Enables server.shutdown=graceful so in-flight HTTP and Kafka commits drain cleanly',
                    'Sets PodDisruptionBudget and adequate minReadySeconds / readinessPeriod'
                ],
                sampleAnswer: 'The classic race is Kubernetes delivering SIGTERM in parallel with asynchronous Endpoints/kube-proxy propagation: Spring closes its HTTP listener immediately while the ingress still routes requests there. Fix it by adding a lifecycle preStop sleep hook (or readiness fail window) before Spring initiates server.shutdown=graceful, allowing load balancers to stop sending new connections while active requests finish.'
            },
            {
                id: 'ch10-p2',
                type: 'technical',
                question: 'Describe your testing strategy for a high-reliability Java / Spring Boot / Kafka microservice.',
                seniorExpectations: 'Shows pragmatic pyramid: fast unit tests for pure domain, slice/Testcontainers for SQL & Kafka, contract verification, and non-flaky CI gates.',
                rubricPoints: [
                    'Keep domain rules and edge invariants in sub-second plain JUnit 5 unit tests',
                    'Verify SQL queries, Flyway migrations, transactions, and Kafka outbox boundaries against real Testcontainers',
                    'Avoid full-spring heavy mocks everywhere; test real HTTP mapping (@WebMvcTest) and API backward compatibility',
                    'Include race/concurrency stress checks where locking exists and run SAST/coverage gates in CI'
                ],
                sampleAnswer: 'Keep domain logic in pure Java so JUnit 5 unit tests execute thousands of edge checks in under a second. Push adapter boundaries (PostgreSQL queries, SKIP LOCKED workers, Flyway DDL, Kafka consumer idempotency, DLT) into Testcontainers suites against real engines, verify REST JSON contracts with @WebMvcTest and OpenAPI checks, and run static analysis plus dependency scans as deterministic CI gates.'
            }
        ]
    }
]));
