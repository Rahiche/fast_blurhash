/// Runs [computation] asynchronously on platforms without `dart:isolate` (Web).
Future<T> runInBackground<T>(T Function() computation) =>
    Future<T>.microtask(computation);
