import type { QuizSeed } from '../infrastructure';

// Deterministic quiz slugs so re-runs are stable.
// Published quizzes must have >= MIN_QUESTIONS_TO_PUBLISH questions.
export const QUIZ_SEEDS: readonly QuizSeed[] = [
  // ── Published: easy quiz, fully attemptable ───────────────────────────────
  {
    slug: 'javascript-fundamentals',
    title: 'JavaScript Fundamentals',
    imageUrl:
      'https://images.unsplash.com/photo-1555066931-4365d14bab8c?auto=format&fit=crop&w=1200&q=80',
    description: 'Test your knowledge of core JavaScript concepts.',
    creatorUsername: 'content_author',
    isFeatured: true,
    isHidden: false,
    categorySlug: 'technology',
    versions: [
      {
        versionNumber: 1,
        status: 'published',
        difficulty: 'easy',
        durationMs: 600_000,
        passingScorePercent: 60,
        rewardXp: 100,
        questions: [
          {
            position: 1,
            questionText: 'Which keyword is used to declare a variable in JavaScript?',
            answerOptions: [
              { position: 1, value: 'var', isCorrect: false },
              { position: 2, value: 'let', isCorrect: true },
              { position: 3, value: 'const', isCorrect: false },
              { position: 4, value: 'Both let and const', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'What will console.log(typeof null) output?',
            answerOptions: [
              { position: 1, value: '"null"', isCorrect: false },
              { position: 2, value: '"undefined"', isCorrect: false },
              { position: 3, value: '"object"', isCorrect: true },
              { position: 4, value: '"number"', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'Which method adds an element to the end of an array?',
            answerOptions: [
              { position: 1, value: 'unshift()', isCorrect: false },
              { position: 2, value: 'push()', isCorrect: true },
              { position: 3, value: 'pop()', isCorrect: false },
              { position: 4, value: 'shift()', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'What does the === operator check for?',
            answerOptions: [
              { position: 1, value: 'Value equality only', isCorrect: false },
              { position: 2, value: 'Reference equality only', isCorrect: false },
              { position: 3, value: 'Value and type equality', isCorrect: true },
              { position: 4, value: 'None of the above', isCorrect: false },
            ],
          },
          {
            position: 5,
            questionText: 'Which built-in method combines two arrays?',
            answerOptions: [
              { position: 1, value: 'merge()', isCorrect: false },
              { position: 2, value: 'concat()', isCorrect: true },
              { position: 3, value: 'combine()', isCorrect: false },
              { position: 4, value: 'join()', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },

  // ── Published: medium quiz with multiple versions ──────────────────────────
  {
    slug: 'system-design-v2',
    title: 'System Design Essentials',
    imageUrl:
      'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1200&q=80',
    description: 'Design scalable distributed systems.',
    creatorUsername: 'content_author',
    isFeatured: false,
    isHidden: false,
    categorySlug: 'technology',
    versions: [
      {
        versionNumber: 1,
        status: 'archived',
        difficulty: 'medium',
        durationMs: 900_000,
        passingScorePercent: 70,
        rewardXp: 200,
        questions: [
          {
            position: 1,
            questionText: 'What does CAP theorem stand for?',
            answerOptions: [
              {
                position: 1,
                value: 'Consistency, Availability, Partition tolerance',
                isCorrect: true,
              },
              { position: 2, value: 'Consistency, Async, Performance', isCorrect: false },
              { position: 3, value: 'Cache, API, Protocol', isCorrect: false },
              { position: 4, value: 'Compute, Allocate, Process', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText:
              'Which caching strategy writes data to the cache and the database simultaneously?',
            answerOptions: [
              { position: 1, value: 'Cache-aside', isCorrect: false },
              { position: 2, value: 'Write-through', isCorrect: true },
              { position: 3, value: 'Write-behind', isCorrect: false },
              { position: 4, value: 'Refresh-ahead', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'What is the primary purpose of a message queue in a distributed system?',
            answerOptions: [
              { position: 1, value: 'Load balancing', isCorrect: false },
              { position: 2, value: 'Decoupling producers and consumers', isCorrect: true },
              { position: 3, value: 'Data replication', isCorrect: false },
              { position: 4, value: 'Authentication', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'Which database type is best suited for hierarchical data?',
            answerOptions: [
              { position: 1, value: 'Relational (SQL)', isCorrect: false },
              { position: 2, value: 'Document store', isCorrect: false },
              { position: 3, value: 'Key-value store', isCorrect: false },
              { position: 4, value: 'Graph database', isCorrect: true },
            ],
          },
          {
            position: 5,
            questionText: 'What does horizontal scaling mean?',
            answerOptions: [
              { position: 1, value: 'Adding more CPU to existing machines', isCorrect: false },
              { position: 2, value: 'Adding more machines to the pool', isCorrect: true },
              { position: 3, value: 'Increasing memory allocation', isCorrect: false },
              { position: 4, value: 'Upgrading disk storage', isCorrect: false },
            ],
          },
        ],
      },
      {
        versionNumber: 2,
        status: 'published',
        difficulty: 'medium',
        durationMs: 1_200_000,
        passingScorePercent: 65,
        rewardXp: 250,
        questions: [
          {
            position: 1,
            questionText: 'In CAP theorem, during a network partition, you must choose between:',
            answerOptions: [
              { position: 1, value: 'Consistency and Availability', isCorrect: true },
              { position: 2, value: 'Consistency and Durability', isCorrect: false },
              { position: 3, value: 'Availability and Durability', isCorrect: false },
              { position: 4, value: 'Consistency and Performance', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText:
              'Which load balancing algorithm routes requests to the server with the fewest active connections?',
            answerOptions: [
              { position: 1, value: 'Round Robin', isCorrect: false },
              { position: 2, value: 'Least Connections', isCorrect: true },
              { position: 3, value: 'IP Hash', isCorrect: false },
              { position: 4, value: 'Random', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'What is eventual consistency?',
            answerOptions: [
              { position: 1, value: 'Data is always immediately consistent', isCorrect: false },
              {
                position: 2,
                value: 'Data will become consistent over time without updates',
                isCorrect: true,
              },
              { position: 3, value: 'Data is never consistent', isCorrect: false },
              { position: 4, value: 'Data is consistent only during reads', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'Which pattern is used to handle repeated requests for the same data?',
            answerOptions: [
              { position: 1, value: 'Circuit Breaker', isCorrect: false },
              { position: 2, value: 'Bulkhead', isCorrect: false },
              { position: 3, value: 'Cache-Aside', isCorrect: true },
              { position: 4, value: 'Saga', isCorrect: false },
            ],
          },
          {
            position: 5,
            questionText: 'What does a reverse proxy provide that a forward proxy does not?',
            answerOptions: [
              { position: 1, value: 'Caching responses from servers', isCorrect: true },
              {
                position: 2,
                value: 'Hiding client IP addresses from the internet',
                isCorrect: false,
              },
              { position: 3, value: 'Bypassing geo-restrictions', isCorrect: false },
              { position: 4, value: 'Compressing outgoing requests', isCorrect: false },
            ],
          },
          {
            position: 6,
            questionText:
              'Which consistency model guarantees that a read always returns the most recent write?',
            answerOptions: [
              { position: 1, value: 'Causal consistency', isCorrect: false },
              { position: 2, value: 'Eventual consistency', isCorrect: false },
              { position: 3, value: 'Strong consistency', isCorrect: true },
              { position: 4, value: 'Read-your-writes consistency', isCorrect: false },
            ],
          },
        ],
      },
      {
        versionNumber: 3,
        status: 'draft',
        difficulty: 'hard',
        durationMs: 1_500_000,
        passingScorePercent: 70,
        rewardXp: 300,
        questions: [
          {
            position: 1,
            questionText: 'What is a benefit of the CQRS pattern?',
            answerOptions: [
              { position: 1, value: 'Single database schema', isCorrect: false },
              { position: 2, value: 'Separation of read and write models', isCorrect: true },
              { position: 3, value: 'Elimination of indexes', isCorrect: false },
              { position: 4, value: 'Automatic data replication', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText:
              'Which technique reduces database load by serving pre-computed query results?',
            answerOptions: [
              { position: 1, value: 'Sharding', isCorrect: false },
              { position: 2, value: 'Materialized views', isCorrect: true },
              { position: 3, value: 'Vertical partitioning', isCorrect: false },
              { position: 4, value: 'Denormalization only', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'What is the primary advantage of a content delivery network (CDN)?',
            answerOptions: [
              { position: 1, value: 'Database replication', isCorrect: false },
              {
                position: 2,
                value: 'Reduced latency by serving from edge locations',
                isCorrect: true,
              },
              { position: 3, value: 'Load balancing between regions', isCorrect: false },
              { position: 4, value: 'Automatic failover', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },

  // ── Draft-only quiz: intentionally below MIN_QUESTIONS_TO_PUBLISH ─────────
  {
    slug: 'data-structures-primer',
    title: 'Data Structures Primer',
    imageUrl:
      'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&w=1200&q=80',
    description: 'Introduction to fundamental data structures.',
    creatorUsername: 'content_author',
    isFeatured: false,
    isHidden: false,
    versions: [
      {
        versionNumber: 1,
        status: 'draft',
        difficulty: 'easy',
        durationMs: 600_000,
        passingScorePercent: 60,
        rewardXp: 100,
        questions: [
          {
            position: 1,
            questionText:
              'What is the time complexity of accessing an element in an array by index?',
            answerOptions: [
              { position: 1, value: 'O(n)', isCorrect: false },
              { position: 2, value: 'O(log n)', isCorrect: false },
              { position: 3, value: 'O(1)', isCorrect: true },
              { position: 4, value: 'O(n log n)', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'Which data structure uses LIFO (Last In, First Out) ordering?',
            answerOptions: [
              { position: 1, value: 'Queue', isCorrect: false },
              { position: 2, value: 'Stack', isCorrect: true },
              { position: 3, value: 'Linked List', isCorrect: false },
              { position: 4, value: 'Heap', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText:
              'What is the worst-case time complexity of searching in a binary search tree?',
            answerOptions: [
              { position: 1, value: 'O(1)', isCorrect: false },
              { position: 2, value: 'O(log n)', isCorrect: false },
              { position: 3, value: 'O(n)', isCorrect: true },
              { position: 4, value: 'O(n^2)', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText:
              'Which hash collision resolution technique chains entries in linked lists?',
            answerOptions: [
              { position: 1, value: 'Linear probing', isCorrect: false },
              { position: 2, value: 'Quadratic probing', isCorrect: false },
              { position: 3, value: 'Separate chaining', isCorrect: true },
              { position: 4, value: 'Robin Hood hashing', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },

  // ── Published hard quiz ───────────────────────────────────────────────────
  {
    slug: 'algorithms-advanced',
    title: 'Advanced Algorithms',
    imageUrl:
      'https://images.unsplash.com/photo-1635070041078-e363dbe005cb?auto=format&fit=crop&w=1200&q=80',
    description: 'Deep dive into complex algorithmic problems.',
    creatorUsername: 'admin_master',
    isFeatured: false,
    isHidden: false,
    categorySlug: 'mathematics',
    versions: [
      {
        versionNumber: 1,
        status: 'published',
        difficulty: 'hard',
        durationMs: 1_800_000,
        passingScorePercent: 75,
        rewardXp: 500,
        questions: [
          {
            position: 1,
            questionText: 'What is the time complexity of merge sort in the average case?',
            explanation:
              'Merge sort splits the array in half log₂(n) times and performs O(n) merging work at every level, giving O(n log n) in best, average, and worst cases.',
            answerOptions: [
              {
                position: 1,
                value: 'O(n)',
                isCorrect: false,
                explanation:
                  'Linear time is only possible for non-comparison sorts like counting or radix sort under constrained keys.',
              },
              {
                position: 2,
                value: 'O(n log n)',
                isCorrect: true,
                explanation:
                  'Dividing into log n levels with O(n) merge work per level produces O(n log n).',
              },
              {
                position: 3,
                value: 'O(n^2)',
                isCorrect: false,
                explanation:
                  'O(n^2) applies to quadratic sorts like bubble, insertion, or worst-case quicksort — not merge sort.',
              },
              {
                position: 4,
                value: 'O(log n)',
                isCorrect: false,
                explanation:
                  'Sorting must inspect every element at least once, so O(log n) is impossible.',
              },
            ],
          },
          {
            position: 2,
            questionText:
              'Which algorithm finds the shortest path in a weighted graph with non-negative edges?',
            explanation:
              'Dijkstra’s algorithm greedily settles the closest unvisited vertex using a priority queue, which is optimal when all edge weights are non-negative.',
            answerOptions: [
              {
                position: 1,
                value: 'Bellman-Ford',
                isCorrect: false,
                explanation:
                  'Bellman-Ford handles negative edge weights too, but runs slower at O(VE) compared to Dijkstra.',
              },
              {
                position: 2,
                value: "Dijkstra's algorithm",
                isCorrect: true,
                explanation:
                  'Dijkstra’s algorithm is the standard single-source shortest path algorithm for non-negative edge weights.',
              },
              {
                position: 3,
                value: 'Floyd-Warshall only',
                isCorrect: false,
                explanation:
                  'Floyd-Warshall computes all-pairs shortest paths in O(V^3), not the canonical single-source choice here.',
              },
              {
                position: 4,
                value: 'DFS',
                isCorrect: false,
                explanation:
                  'Depth-First Search ignores edge weights and does not guarantee shortest paths even in unweighted graphs.',
              },
            ],
          },
          {
            position: 3,
            questionText:
              'What is the space complexity of a recursive implementation of merge sort?',
            explanation:
              'Standard top-down merge sort allocates an auxiliary buffer of size O(n) for merging, which dominates the O(log n) recursion stack.',
            answerOptions: [
              {
                position: 1,
                value: 'O(1)',
                isCorrect: false,
                explanation:
                  'Standard merge sort is not in-place because merging subarrays requires auxiliary storage.',
              },
              {
                position: 2,
                value: 'O(log n)',
                isCorrect: false,
                explanation:
                  'O(log n) accounts only for the recursion call stack, omitting the O(n) merge buffer.',
              },
              {
                position: 3,
                value: 'O(n)',
                isCorrect: true,
                explanation:
                  'The temporary merge array needs O(n) extra space, which dominates the O(log n) call stack.',
              },
              {
                position: 4,
                value: 'O(n^2)',
                isCorrect: false,
                explanation:
                  'Reusing or freeing buffers per merge level keeps total auxiliary memory linear, not quadratic.',
              },
            ],
          },
          {
            position: 4,
            questionText:
              'In the context of dynamic programming, what does "optimal substructure" mean?',
            explanation:
              'Dynamic programming relies on two properties: optimal substructure and overlapping subproblems.',
            answerOptions: [
              {
                position: 1,
                value: 'All subproblems are equally sized',
                isCorrect: false,
                explanation:
                  'Subproblems can vary widely in size and still exhibit optimal substructure.',
              },
              {
                position: 2,
                value: 'Optimal solution can be built from optimal solutions of subproblems',
                isCorrect: true,
                explanation:
                  'A global optimum can be constructed directly by combining optimal solutions to smaller subproblems.',
              },
              {
                position: 3,
                value: 'All solutions must be stored',
                isCorrect: false,
                explanation:
                  'Storing subproblem results is memoization/tabulation, not the definition of optimal substructure.',
              },
              {
                position: 4,
                value: 'The problem has no overlapping subproblems',
                isCorrect: false,
                explanation:
                  'Dynamic programming specifically benefits when subproblems DO overlap.',
              },
            ],
          },
          {
            position: 5,
            questionText:
              'Which technique transforms a recursive solution into an iterative one using a stack?',
            explanation:
              'Replacing implicit call-stack frames with an explicit heap-allocated stack avoids stack overflow while preserving traversal order.',
            answerOptions: [
              {
                position: 1,
                value: 'Memoization',
                isCorrect: false,
                explanation:
                  'Memoization caches recursive return values without eliminating recursion.',
              },
              {
                position: 2,
                value: 'Tabulation',
                isCorrect: false,
                explanation:
                  'Tabulation fills a bottom-up DP table rather than simulating call frames with a stack.',
              },
              {
                position: 3,
                value: 'Stack emulation',
                isCorrect: true,
                explanation:
                  'Explicit stack emulation mirrors the runtime call stack inside an iterative loop.',
              },
              {
                position: 4,
                value: 'Tail call optimization',
                isCorrect: false,
                explanation:
                  'Tail call optimization is a compiler transformation for tail-recursive functions that reuses a single frame.',
              },
            ],
          },
          {
            position: 6,
            questionText: 'What is the time complexity of binary search on a sorted array?',
            explanation:
              'Binary search compares the middle element and discards half of the remaining sorted range on each step.',
            answerOptions: [
              {
                position: 1,
                value: 'O(n)',
                isCorrect: false,
                explanation:
                  'O(n) is linear search, which checks elements one by one without exploiting sorted order.',
              },
              {
                position: 2,
                value: 'O(log n)',
                isCorrect: true,
                explanation:
                  'Halving n elements until 1 remains takes at most ⌊log₂(n)⌋ + 1 comparisons.',
              },
              {
                position: 3,
                value: 'O(n log n)',
                isCorrect: false,
                explanation:
                  'O(n log n) is the cost of sorting the array, not searching an already-sorted one.',
              },
              {
                position: 4,
                value: 'O(1)',
                isCorrect: false,
                explanation:
                  'O(1) is only the best case (when the target happens to be at the midpoint) or hash-table lookup.',
              },
            ],
          },
        ],
      },
    ],
  },

  // ── Published history quiz ────────────────────────────────────────────────
  {
    slug: 'world-history-chronicles',
    title: 'World History Chronicles',
    imageUrl:
      'https://images.unsplash.com/photo-1552832230-c0197dd311b5?auto=format&fit=crop&w=1200&q=80',
    description:
      'Test your knowledge of major world civilizations, revolutions, and historic leaders.',
    creatorUsername: 'content_author',
    isFeatured: true,
    isHidden: false,
    categorySlug: 'history',
    versions: [
      {
        versionNumber: 1,
        status: 'published',
        difficulty: 'medium',
        durationMs: 900_000,
        passingScorePercent: 60,
        rewardXp: 200,
        questions: [
          {
            position: 1,
            questionText:
              'In which year did the French Revolution begin with the storming of the Bastille?',
            answerOptions: [
              { position: 1, value: '1776', isCorrect: false },
              { position: 2, value: '1789', isCorrect: true },
              { position: 3, value: '1804', isCorrect: false },
              { position: 4, value: '1815', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'Who was the first Emperor of a unified China?',
            answerOptions: [
              { position: 1, value: 'Qin Shi Huang', isCorrect: true },
              { position: 2, value: 'Kublai Khan', isCorrect: false },
              { position: 3, value: 'Sun Yat-sen', isCorrect: false },
              { position: 4, value: 'Emperor Wu of Han', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'The ancient city of Alexandria was founded by which historical leader?',
            answerOptions: [
              { position: 1, value: 'Julius Caesar', isCorrect: false },
              { position: 2, value: 'Alexander the Great', isCorrect: true },
              { position: 3, value: 'Ptolemy I', isCorrect: false },
              { position: 4, value: 'Pericles', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'Which civilization built the ancient citadel of Machu Picchu?',
            answerOptions: [
              { position: 1, value: 'Aztec', isCorrect: false },
              { position: 2, value: 'Maya', isCorrect: false },
              { position: 3, value: 'Inca', isCorrect: true },
              { position: 4, value: 'Olmec', isCorrect: false },
            ],
          },
          {
            position: 5,
            questionText: 'The Magna Carta was signed in England in what year?',
            answerOptions: [
              { position: 1, value: '1066', isCorrect: false },
              { position: 2, value: '1215', isCorrect: true },
              { position: 3, value: '1492', isCorrect: false },
              { position: 4, value: '1688', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },

  // ── Published geography quiz ──────────────────────────────────────────────
  {
    slug: 'world-geography-explorer',
    title: 'World Geography Explorer',
    imageUrl:
      'https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1200&q=80',
    description: 'Explore world capitals, highest mountain peaks, and iconic rivers.',
    creatorUsername: 'content_author',
    isFeatured: true,
    isHidden: false,
    categorySlug: 'geography',
    versions: [
      {
        versionNumber: 1,
        status: 'published',
        difficulty: 'easy',
        durationMs: 600_000,
        passingScorePercent: 60,
        rewardXp: 120,
        questions: [
          {
            position: 1,
            questionText: 'What is the capital city of Australia?',
            answerOptions: [
              { position: 1, value: 'Sydney', isCorrect: false },
              { position: 2, value: 'Melbourne', isCorrect: false },
              { position: 3, value: 'Canberra', isCorrect: true },
              { position: 4, value: 'Brisbane', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'Which is the longest river in the world?',
            answerOptions: [
              { position: 1, value: 'Amazon River', isCorrect: false },
              { position: 2, value: 'Nile River', isCorrect: true },
              { position: 3, value: 'Yangtze River', isCorrect: false },
              { position: 4, value: 'Mississippi River', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'Mount Everest is located in which mountain range?',
            answerOptions: [
              { position: 1, value: 'The Andes', isCorrect: false },
              { position: 2, value: 'The Rockies', isCorrect: false },
              { position: 3, value: 'The Himalayas', isCorrect: true },
              { position: 4, value: 'The Alps', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'Which country has the most natural lakes in the world?',
            answerOptions: [
              { position: 1, value: 'Canada', isCorrect: true },
              { position: 2, value: 'Russia', isCorrect: false },
              { position: 3, value: 'United States', isCorrect: false },
              { position: 4, value: 'Finland', isCorrect: false },
            ],
          },
          {
            position: 5,
            questionText: 'Which strait separates Spain and Morocco?',
            answerOptions: [
              { position: 1, value: 'Strait of Malacca', isCorrect: false },
              { position: 2, value: 'Strait of Gibraltar', isCorrect: true },
              { position: 3, value: 'Bosphorus Strait', isCorrect: false },
              { position: 4, value: 'Bering Strait', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },

  // ── Published science quiz ────────────────────────────────────────────────
  {
    slug: 'modern-science-wonders',
    title: 'Wonders of Modern Science',
    imageUrl:
      'https://images.unsplash.com/photo-1462331940025-496dfbfc7564?auto=format&fit=crop&w=1200&q=80',
    description: 'Discover the laws of physics, chemical elements, and mysteries of the cosmos.',
    creatorUsername: 'content_author',
    isFeatured: true,
    isHidden: false,
    categorySlug: 'science',
    versions: [
      {
        versionNumber: 1,
        status: 'published',
        difficulty: 'medium',
        durationMs: 720_000,
        passingScorePercent: 60,
        rewardXp: 180,
        questions: [
          {
            position: 1,
            questionText: 'What is the most abundant chemical element in the observable universe?',
            answerOptions: [
              { position: 1, value: 'Helium', isCorrect: false },
              { position: 2, value: 'Oxygen', isCorrect: false },
              { position: 3, value: 'Hydrogen', isCorrect: true },
              { position: 4, value: 'Carbon', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'What is the speed of light in a vacuum approximately?',
            answerOptions: [
              { position: 1, value: '150,000 km/s', isCorrect: false },
              { position: 2, value: '300,000 km/s', isCorrect: true },
              { position: 3, value: '450,000 km/s', isCorrect: false },
              { position: 4, value: '1,000,000 km/s', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'Which organelle is known as the powerhouse of the eukaryotic cell?',
            answerOptions: [
              { position: 1, value: 'Ribosome', isCorrect: false },
              { position: 2, value: 'Mitochondrion', isCorrect: true },
              { position: 3, value: 'Endoplasmic reticulum', isCorrect: false },
              { position: 4, value: 'Golgi apparatus', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'What is the chemical symbol for gold on the periodic table?',
            answerOptions: [
              { position: 1, value: 'Ag', isCorrect: false },
              { position: 2, value: 'Au', isCorrect: true },
              { position: 3, value: 'Fe', isCorrect: false },
              { position: 4, value: 'Gd', isCorrect: false },
            ],
          },
          {
            position: 5,
            questionText: 'Which subatomic particle carries a negative electric charge?',
            answerOptions: [
              { position: 1, value: 'Proton', isCorrect: false },
              { position: 2, value: 'Neutron', isCorrect: false },
              { position: 3, value: 'Electron', isCorrect: true },
              { position: 4, value: 'Positron', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },

  // ── Published sports quiz ─────────────────────────────────────────────────
  {
    slug: 'global-sports-trivia',
    title: 'Global Sports & Athletic Trivia',
    imageUrl:
      'https://images.unsplash.com/photo-1579952363873-27f3bade9f55?auto=format&fit=crop&w=1200&q=80',
    description:
      'Test your knowledge of the Olympics, world soccer, basketball records, and rules.',
    creatorUsername: 'content_author',
    isFeatured: true,
    isHidden: false,
    categorySlug: 'sports',
    versions: [
      {
        versionNumber: 1,
        status: 'published',
        difficulty: 'easy',
        durationMs: 600_000,
        passingScorePercent: 60,
        rewardXp: 120,
        questions: [
          {
            position: 1,
            questionText: 'How many players are on the court for one basketball team during play?',
            answerOptions: [
              { position: 1, value: '4', isCorrect: false },
              { position: 2, value: '5', isCorrect: true },
              { position: 3, value: '6', isCorrect: false },
              { position: 4, value: '7', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'Which country won the inaugural FIFA World Cup in 1930?',
            answerOptions: [
              { position: 1, value: 'Brazil', isCorrect: false },
              { position: 2, value: 'Argentina', isCorrect: false },
              { position: 3, value: 'Uruguay', isCorrect: true },
              { position: 4, value: 'Italy', isCorrect: false },
            ],
          },
          {
            position: 3,
            questionText: 'How long is an official Olympic swimming pool in meters?',
            answerOptions: [
              { position: 1, value: '25 meters', isCorrect: false },
              { position: 2, value: '50 meters', isCorrect: true },
              { position: 3, value: '75 meters', isCorrect: false },
              { position: 4, value: '100 meters', isCorrect: false },
            ],
          },
          {
            position: 4,
            questionText: 'In tennis, what term denotes a score of zero?',
            answerOptions: [
              { position: 1, value: 'Null', isCorrect: false },
              { position: 2, value: 'Blank', isCorrect: false },
              { position: 3, value: 'Love', isCorrect: true },
              { position: 4, value: 'Fault', isCorrect: false },
            ],
          },
          {
            position: 5,
            questionText: 'The ancient Olympic Games originated in which country?',
            answerOptions: [
              { position: 1, value: 'Rome', isCorrect: false },
              { position: 2, value: 'Greece', isCorrect: true },
              { position: 3, value: 'Egypt', isCorrect: false },
              { position: 4, value: 'Persia', isCorrect: false },
            ],
          },
        ],
      },
    ],
  },
];
