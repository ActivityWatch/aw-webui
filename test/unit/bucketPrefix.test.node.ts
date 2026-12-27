import { bucketPrefix, bucketPrefixChoices, bucketsForSelection } from '~/util/bucketPrefix';

const media = (host: string) => ({ id: `aw-watcher-media-player_${host}`, hostname: host });

describe('bucketPrefix', () => {
  test('strips the hostname, even one containing underscores', () => {
    expect(bucketPrefix(media('laptop'))).toBe('aw-watcher-media-player_');
    expect(bucketPrefix(media('old_laptop'))).toBe('aw-watcher-media-player_');
  });

  test('gives a bucket copied by aw-sync the prefix of the original', () => {
    const synced = (host: string) => ({
      id: `aw-watcher-media-player_${host}-synced-from-${host}`,
      hostname: host,
    });
    expect(bucketPrefix(synced('desktop'))).toBe('aw-watcher-media-player_');
    expect(bucketPrefix(synced('old_desktop'))).toBe('aw-watcher-media-player_');
  });

  test.each([
    [{ id: 'aw-watcher-window_laptop' }],
    [{ id: 'aw-watcher-window_laptop', hostname: '' }],
    [{ id: 'my-custom-bucket', hostname: 'laptop' }],
    [{ id: '_laptop', hostname: 'laptop' }],
  ])('has no prefix for %j', bucket => {
    expect(bucketPrefix(bucket)).toBeNull();
  });
});

describe('bucketsForSelection', () => {
  const buckets = [
    media('new'),
    media('old'),
    { id: 'aw-watcher-media-player-extra_new', hostname: 'new' },
    { id: 'aw-watcher-window_new', hostname: 'new' },
  ];

  test('a prefix selects every bucket starting with it', () => {
    expect(bucketsForSelection('aw-watcher-media-player_', buckets)).toEqual([
      'aw-watcher-media-player_new',
      'aw-watcher-media-player_old',
    ]);
  });

  test('a bucket id selects only itself, even before the buckets are loaded', () => {
    expect(bucketsForSelection('aw-watcher-window_new', buckets)).toEqual([
      'aw-watcher-window_new',
    ]);
    expect(bucketsForSelection('aw-watcher-window_new', [])).toEqual(['aw-watcher-window_new']);
  });

  test('nothing is selected', () => {
    expect(bucketsForSelection('', buckets)).toEqual([]);
  });
});

describe('bucketPrefixChoices', () => {
  test('offers prefixes shared by at least two buckets', () => {
    const buckets = [media('new'), media('old'), { id: 'aw-watcher-window_new', hostname: 'new' }];
    expect(bucketPrefixChoices(buckets)).toEqual([
      { prefix: 'aw-watcher-media-player_', count: 2 },
    ]);
  });

  test('offers a prefix when every bucket for the watcher is an aw-sync copy', () => {
    const buckets = ['desktop', 'phone'].map(host => ({
      id: `aw-watcher-media-player_${host}-synced-from-${host}`,
      hostname: host,
    }));
    expect(bucketPrefixChoices(buckets)).toEqual([
      { prefix: 'aw-watcher-media-player_', count: 2 },
    ]);
  });

  test('keeps a saved prefix even when it matches fewer buckets', () => {
    expect(bucketPrefixChoices([media('new')], 'aw-watcher-media-player_')).toEqual([
      { prefix: 'aw-watcher-media-player_', count: 1 },
    ]);
    expect(bucketPrefixChoices([], 'aw-watcher-media-player_')).toEqual([
      { prefix: 'aw-watcher-media-player_', count: 0 },
    ]);
  });

  test('a selected bucket id adds no prefix choice', () => {
    expect(bucketPrefixChoices([media('new')], 'aw-watcher-media-player_new')).toEqual([]);
  });
});

test('a device selection narrows what a prefix covers, not which prefixes are offered', () => {
  const buckets = [media('laptop'), media('phone')];
  const prefix = 'aw-watcher-media-player_';
  expect(bucketsForSelection(prefix, buckets, ['phone'])).toEqual([`${prefix}phone`]);
  expect(bucketPrefixChoices(buckets, '', ['phone'])).toEqual([{ prefix, count: 1 }]);
  expect(bucketPrefixChoices(buckets, '', null)).toEqual([{ prefix, count: 2 }]);
});
