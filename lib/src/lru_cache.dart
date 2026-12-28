import 'dart:collection';

/// Bounded least-recently-used (LRU) cache backed by [LinkedHashMap].
final class LruCache<K, V> {
  LruCache({int maxEntries = 100}) : _maxEntries = maxEntries {
    if (maxEntries < 0) {
      throw ArgumentError.value(maxEntries, 'maxEntries', 'Must be >= 0.');
    }
  }

  final LinkedHashMap<K, V> _map = LinkedHashMap<K, V>();
  int _maxEntries;

  /// Maximum number of entries retained by this cache.
  int get maxEntries => _maxEntries;

  set maxEntries(int value) {
    if (value < 0) {
      throw ArgumentError.value(value, 'maxEntries', 'Must be >= 0.');
    }
    _maxEntries = value;
    _evictIfNeeded();
  }

  /// Current number of cached entries.
  int get length => _map.length;

  /// Looks up [key] and marks it as most-recently used if present.
  V? get(K key) {
    final value = _map.remove(key);
    if (value != null) {
      _map[key] = value;
    }
    return value;
  }

  /// Inserts or updates [key] with [value], evicting oldest entries if needed.
  void put(K key, V value) {
    if (_maxEntries == 0) return;
    _map.remove(key);
    _map[key] = value;
    _evictIfNeeded();
  }

  /// Removes all cached entries.
  void clear() => _map.clear();

  void _evictIfNeeded() {
    while (_map.length > _maxEntries) {
      _map.remove(_map.keys.first);
    }
  }
}
