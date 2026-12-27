<?php

namespace Hooey\SecondhandSold\Controller;

use Carbon\Carbon;
use Flarum\Discussion\Discussion;
use Flarum\Http\RequestUtil;
use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\User;
use Illuminate\Database\Capsule\Manager as DB;
use Illuminate\Support\Arr;
use Laminas\Diactoros\Response\JsonResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use Psr\Http\Server\RequestHandlerInterface;

/**
 * Discussion marks and series (one extension, three boards).
 *
 * GET  /api/hooey/secondhand-config        public config + counts
 * GET  /api/hooey/secondhand-list?ids=1,2  badge map for lists
 * GET  /api/hooey/secondhand/{id}          status for one discussion
 * POST /api/hooey/secondhand/{id}/toggle   {sold: bool} (secondhand)
 * POST /api/hooey/secondhand/{id}/mark     {kind} (see below)
 * POST /api/hooey/secondhand/{id}/series   {name, episode} (series)
 *
 * Boards, by configured tag slug:
 * - Secondhand (default "secondhand"): a discussion is 出售 (sell)
 *   by default, 求购 (want) when marked kind=want, and 已售 (sold)
 *   while a hooey_secondhand_sold row exists (sold wins over want).
 *   Marking back deletes the sold row; both directions idempotent.
 * - Lost-and-found (default "property-service", lost_enabled): no
 *   badge until the author marks 失物 (lost) / 招领 (found) /
 *   已认领 (claimed); kind=none clears the mark.
 * - Series (default "scenery", series_enabled): the author sets a
 *   series name + episode （连载名 + 期数）; the discussion shows
 *   the same-author, same-name directory with prev/next links.
 *   An empty name clears the series.
 *
 * Only the discussion author or an admin may change marks/series.
 * Sticky discussions (e.g. a board rules post) are excluded by
 * default: no badge, no card, not counted, in no filter. List
 * filtering is server-side via the "secondhand" discussion search
 * filter (filter[secondhand]=sell|want|sold|onsale|lost|found|
 * claimed), so pagination stays correct; see Search\SecondhandFilter.
 * Series siblings are limited to discussions the actor can see.
 */
class SecondhandController implements RequestHandlerInterface
{
    private const LABELS = [
        'sell' => '出售',
        'want' => '求购',
        'sold' => '已售',
        'lost' => '失物',
        'found' => '招领',
        'claimed' => '已认领',
    ];

    public function __construct(private SettingsRepositoryInterface $settings)
    {
    }

    private function get(string $key, string $default = ''): string
    {
        $value = $this->settings->get('leungking-secondhand-sold.'.$key, $default);

        return $value === null ? $default : (string) $value;
    }

    private function on(string $key): bool
    {
        return $this->get($key, '1') !== '0';
    }

    private function slug(string $key, string $default): string
    {
        $slug = trim($this->get($key, $default));

        return $slug === '' ? $default : $slug;
    }

    private function tagSlug(): string
    {
        return $this->slug('tag_slug', 'secondhand');
    }

    private function lostTagSlug(): string
    {
        return $this->slug('lost_tag_slug', 'property-service');
    }

    private function seriesTagSlug(): string
    {
        return $this->slug('series_tag_slug', 'scenery');
    }

    public function handle(ServerRequestInterface $request): ResponseInterface
    {
        $actor = RequestUtil::getActor($request);
        $path = $request->getUri()->getPath();

        if (! $this->on('enabled')) {
            return new JsonResponse(['data' => ['enabled' => false]]);
        }

        if (str_ends_with($path, '/secondhand-config')) {
            return new JsonResponse(['data' => $this->configPayload($actor)]);
        }

        if (str_ends_with($path, '/secondhand-list')) {
            return $this->listPayload($actor, $request);
        }

        $id = (int) Arr::get($request->getAttribute('routeParameters'), 'id');
        $discussion = Discussion::query()->whereVisibleTo($actor)->find($id);
        if (! $discussion) {
            return new JsonResponse(['errors' => [['detail' => '帖子不存在或不可见。']]], 404);
        }

        $body = $request->getParsedBody();
        $body = is_array($body) ? $body : [];

        if (str_ends_with($path, '/toggle')) {
            return $this->toggle($actor, $discussion, ! empty($body['sold']));
        }
        if (str_ends_with($path, '/mark')) {
            return $this->mark($actor, $discussion, trim((string) ($body['kind'] ?? '')));
        }
        if (str_ends_with($path, '/series')) {
            return $this->saveSeries($actor, $discussion, $body);
        }

        return new JsonResponse(['data' => $this->payload($actor, $discussion)]);
    }

    private function configPayload(User $actor): array
    {
        $counts = $this->counts($actor);
        $lostCounts = $this->lostCounts($actor);

        return [
            'enabled' => true,
            'tag_slug' => $this->tagSlug(),
            'lost_enabled' => $this->on('lost_enabled'),
            'lost_tag_slug' => $this->lostTagSlug(),
            'series_enabled' => $this->on('series_enabled'),
            'series_tag_slug' => $this->seriesTagSlug(),
            'show_onsale_badge' => $this->on('show_onsale_badge'),
            'show_filter_bar' => $this->on('show_filter_bar'),
            'sell_count' => $counts['sell'],
            'want_count' => $counts['want'],
            'onsale_count' => $counts['sell'] + $counts['want'],
            'sold_count' => $counts['sold'],
            'total_count' => $counts['sell'] + $counts['want'] + $counts['sold'],
            'lost_count' => $lostCounts['lost'],
            'found_count' => $lostCounts['found'],
            'claimed_count' => $lostCounts['claimed'],
            'lost_total_count' => $lostCounts['total'],
        ];
    }

    /** Visible discussions in a tag, sticky excluded per setting. */
    private function boardQuery(User $actor, string $slug)
    {
        $query = Discussion::query()
            ->whereVisibleTo($actor)
            ->whereIn('discussions.id', function ($query) use ($slug) {
                $query->select('discussion_tag.discussion_id')
                    ->from('discussion_tag')
                    ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                    ->where('tags.slug', $slug);
            });
        if ($this->on('exclude_sticky') && DB::schema()->hasColumn('discussions', 'is_sticky')) {
            $query->where('discussions.is_sticky', false);
        }

        return $query;
    }

    /** Visible secondhand discussions, split by status. */
    private function counts(User $actor): array
    {
        $base = $this->boardQuery($actor, $this->tagSlug());
        $total = (clone $base)->count('discussions.id');
        $sold = (clone $base)
            ->whereIn('discussions.id', function ($query) {
                $query->select('discussion_id')->from('hooey_secondhand_sold');
            })
            ->count('discussions.id');
        $want = (clone $base)
            ->whereNotIn('discussions.id', function ($query) {
                $query->select('discussion_id')->from('hooey_secondhand_sold');
            })
            ->whereIn('discussions.id', function ($query) {
                $query->select('discussion_id')->from('hooey_discussion_marks')->where('kind', 'want');
            })
            ->count('discussions.id');

        return [
            'sold' => $sold,
            'want' => $want,
            'sell' => max(0, $total - $sold - $want),
        ];
    }

    /** Visible lost-and-found discussions, split by mark. */
    private function lostCounts(User $actor): array
    {
        if (! $this->on('lost_enabled')) {
            return ['lost' => 0, 'found' => 0, 'claimed' => 0, 'total' => 0];
        }
        $base = $this->boardQuery($actor, $this->lostTagSlug());
        $counts = ['total' => (clone $base)->count('discussions.id')];
        foreach (['lost', 'found', 'claimed'] as $kind) {
            $counts[$kind] = (clone $base)
                ->whereIn('discussions.id', function ($query) use ($kind) {
                    $query->select('discussion_id')->from('hooey_discussion_marks')->where('kind', $kind);
                })
                ->count('discussions.id');
        }

        return $counts;
    }

    /** Which board a discussion belongs to, or null. */
    private function boardOf(Discussion $discussion): ?string
    {
        $slugs = DB::table('discussion_tag')
            ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
            ->where('discussion_tag.discussion_id', (int) $discussion->id)
            ->pluck('tags.slug')
            ->all();
        if (in_array($this->tagSlug(), $slugs, true)) {
            return 'secondhand';
        }
        if ($this->on('lost_enabled') && in_array($this->lostTagSlug(), $slugs, true)) {
            return 'lost';
        }
        if ($this->on('series_enabled') && in_array($this->seriesTagSlug(), $slugs, true)) {
            return 'series';
        }

        return null;
    }

    private function isExcluded(Discussion $discussion): bool
    {
        return $this->on('exclude_sticky') && ! empty($discussion->is_sticky);
    }

    private function canMark(User $actor, Discussion $discussion): bool
    {
        if ($actor->isGuest()) {
            return false;
        }

        return $actor->isAdmin() || (int) $actor->id === (int) $discussion->user_id;
    }

    private function markRow(int $discussionId)
    {
        return DB::table('hooey_discussion_marks')->where('discussion_id', $discussionId)->first();
    }

    private function upsertMark(int $discussionId, int $actorId, array $values): void
    {
        $now = Carbon::now('UTC')->toDateTimeString();
        $values += ['marked_by' => $actorId, 'updated_at' => $now];
        if ($this->markRow($discussionId)) {
            DB::table('hooey_discussion_marks')->where('discussion_id', $discussionId)->update($values);
        } else {
            DB::table('hooey_discussion_marks')->insert($values + [
                'discussion_id' => $discussionId,
                'created_at' => $now,
            ]);
        }
    }

    private function toggle(User $actor, Discussion $discussion, bool $sold): ResponseInterface
    {
        if ($this->boardOf($discussion) !== 'secondhand' || $this->isExcluded($discussion)) {
            return new JsonResponse(['errors' => [['detail' => '该帖不在二手板块。']]], 422);
        }
        if (! $this->canMark($actor, $discussion)) {
            return new JsonResponse(['errors' => [['detail' => '只有发帖作者或管理员可以标记已售/出售。']]], 403);
        }

        $discussionId = (int) $discussion->id;
        if ($sold) {
            // Idempotent: re-marking keeps the original sold time.
            DB::table('hooey_secondhand_sold')->insertOrIgnore([
                'discussion_id' => $discussionId,
                'sold_by' => (int) $actor->id,
                'sold_at' => Carbon::now('UTC')->toDateTimeString(),
                'created_at' => Carbon::now('UTC')->toDateTimeString(),
                'updated_at' => Carbon::now('UTC')->toDateTimeString(),
            ]);
        } else {
            DB::table('hooey_secondhand_sold')->where('discussion_id', $discussionId)->delete();
        }

        return new JsonResponse(['data' => $this->payload($actor, $discussion)]);
    }

    private function mark(User $actor, Discussion $discussion, string $kind): ResponseInterface
    {
        $board = $this->boardOf($discussion);
        $allowed = match ($board) {
            'secondhand' => ['want', 'sell'],
            'lost' => ['lost', 'found', 'claimed', 'none'],
            default => [],
        };
        if ($allowed === [] || $this->isExcluded($discussion)) {
            return new JsonResponse(['errors' => [['detail' => '该帖不能标记。']]], 422);
        }
        if (! in_array($kind, $allowed, true)) {
            return new JsonResponse(['errors' => [['detail' => '标记类型不正确。']]], 422);
        }
        if (! $this->canMark($actor, $discussion)) {
            return new JsonResponse(['errors' => [['detail' => '只有发帖作者或管理员可以标记。']]], 403);
        }

        // sell / none both mean "no kind mark".
        $this->upsertMark((int) $discussion->id, (int) $actor->id, [
            'kind' => in_array($kind, ['sell', 'none'], true) ? null : $kind,
        ]);

        return new JsonResponse(['data' => $this->payload($actor, $discussion)]);
    }

    private function saveSeries(User $actor, Discussion $discussion, array $body): ResponseInterface
    {
        if ($this->boardOf($discussion) !== 'series' || $this->isExcluded($discussion)) {
            return new JsonResponse(['errors' => [['detail' => '该帖不在连载板块。']]], 422);
        }
        if (! $this->canMark($actor, $discussion)) {
            return new JsonResponse(['errors' => [['detail' => '只有发帖作者或管理员可以设置连载。']]], 403);
        }

        $name = trim((string) ($body['name'] ?? ''));
        if ($name === '') {
            $this->upsertMark((int) $discussion->id, (int) $actor->id, [
                'series_name' => null,
                'series_episode' => null,
            ]);

            return new JsonResponse(['data' => $this->payload($actor, $discussion)]);
        }
        $episode = filter_var($body['episode'] ?? null, FILTER_VALIDATE_INT);
        if ($episode === false || $episode < 1 || $episode > 9999) {
            return new JsonResponse(['errors' => [['detail' => '期数不正确（1 到 9999）。']]], 422);
        }

        $this->upsertMark((int) $discussion->id, (int) $actor->id, [
            'series_name' => mb_substr($name, 0, 60),
            'series_episode' => $episode,
        ]);

        return new JsonResponse(['data' => $this->payload($actor, $discussion)]);
    }

    private function listPayload(User $actor, ServerRequestInterface $request): ResponseInterface
    {
        $params = $request->getQueryParams();
        $ids = array_values(array_unique(array_filter(array_map(
            'intval',
            explode(',', (string) ($params['ids'] ?? ''))
        ))));
        $ids = array_slice($ids, 0, 100);
        if ($ids === []) {
            return new JsonResponse(['data' => ['enabled' => true, 'items' => new \stdClass()]]);
        }

        $slugs = [$this->tagSlug()];
        if ($this->on('lost_enabled')) {
            $slugs[] = $this->lostTagSlug();
        }
        if ($this->on('series_enabled')) {
            $slugs[] = $this->seriesTagSlug();
        }

        // Only discussions the actor can see, in one of the boards.
        $discussions = Discussion::query()
            ->whereVisibleTo($actor)
            ->whereIn('discussions.id', $ids)
            ->whereIn('discussions.id', function ($query) use ($slugs) {
                $query->select('discussion_tag.discussion_id')
                    ->from('discussion_tag')
                    ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                    ->whereIn('tags.slug', $slugs);
            })
            ->get(DB::schema()->hasColumn('discussions', 'is_sticky')
                ? ['discussions.id', 'discussions.is_sticky']
                : ['discussions.id']);

        $visibleIds = $discussions->map(fn ($d) => (int) $d->id)->all();
        $tagsByDiscussion = [];
        foreach (DB::table('discussion_tag')
            ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
            ->whereIn('discussion_tag.discussion_id', $visibleIds === [] ? [0] : $visibleIds)
            ->whereIn('tags.slug', $slugs)
            ->get(['discussion_tag.discussion_id', 'tags.slug']) as $row) {
            $tagsByDiscussion[(int) $row->discussion_id][] = $row->slug;
        }
        $soldIds = DB::table('hooey_secondhand_sold')
            ->whereIn('discussion_id', $ids)
            ->pluck('discussion_id')
            ->map(fn ($v) => (int) $v)
            ->all();
        $marks = DB::table('hooey_discussion_marks')
            ->whereIn('discussion_id', $ids)
            ->get()
            ->keyBy('discussion_id');

        $items = [];
        foreach ($discussions as $discussion) {
            if ($this->isExcluded($discussion)) {
                continue;
            }
            $id = (int) $discussion->id;
            $boardSlugs = $tagsByDiscussion[$id] ?? [];
            $mark = $marks->get($id);
            if (in_array($this->tagSlug(), $boardSlugs, true)) {
                $status = in_array($id, $soldIds, true)
                    ? 'sold'
                    : (($mark && $mark->kind === 'want') ? 'want' : 'sell');
                $items[(string) $id] = [
                    'board' => 'secondhand',
                    'sold' => $status === 'sold',
                    'status' => $status,
                    'label' => self::LABELS[$status],
                ];
            } elseif ($this->on('lost_enabled') && in_array($this->lostTagSlug(), $boardSlugs, true)) {
                $kind = $mark->kind ?? null;
                if (in_array($kind, ['lost', 'found', 'claimed'], true)) {
                    $items[(string) $id] = [
                        'board' => 'lost',
                        'sold' => false,
                        'status' => $kind,
                        'label' => self::LABELS[$kind],
                    ];
                }
            } elseif ($this->on('series_enabled') && in_array($this->seriesTagSlug(), $boardSlugs, true)) {
                if ($mark && $mark->series_name) {
                    $items[(string) $id] = [
                        'board' => 'series',
                        'sold' => false,
                        'status' => 'series',
                        'label' => $mark->series_name.' · 第'.$mark->series_episode.'期',
                    ];
                }
            }
        }

        return new JsonResponse(['data' => [
            'enabled' => true,
            'show_onsale_badge' => $this->on('show_onsale_badge'),
            'items' => $items === [] ? new \stdClass() : $items,
        ]]);
    }

    private function payload(User $actor, Discussion $discussion): array
    {
        $board = $this->isExcluded($discussion) ? null : $this->boardOf($discussion);
        $discussionId = (int) $discussion->id;
        $mark = $board ? $this->markRow($discussionId) : null;
        $soldRow = $board === 'secondhand'
            ? DB::table('hooey_secondhand_sold')->where('discussion_id', $discussionId)->first()
            : null;

        $status = null;
        if ($board === 'secondhand') {
            $status = $soldRow ? 'sold' : (($mark && $mark->kind === 'want') ? 'want' : 'sell');
        } elseif ($board === 'lost' && $mark && in_array($mark->kind, ['lost', 'found', 'claimed'], true)) {
            $status = $mark->kind;
        }

        return [
            'enabled' => true,
            'discussion_id' => $discussionId,
            'board' => $board,
            'is_secondhand' => $board === 'secondhand',
            'sold' => $soldRow !== null,
            'sold_at' => $soldRow ? $this->formatTime($soldRow->sold_at) : null,
            'kind' => $mark->kind ?? null,
            'status' => $status,
            'status_label' => $status ? self::LABELS[$status] : null,
            'can_mark' => $board !== null && $this->canMark($actor, $discussion),
            'logged_in' => ! $actor->isGuest(),
            'series' => $board === 'series' ? $this->seriesPayload($actor, $discussion, $mark) : null,
        ];
    }

    /** Series name/episode plus the visible same-author directory. */
    private function seriesPayload(User $actor, Discussion $discussion, $mark): array
    {
        $base = [
            'name' => $mark->series_name ?? null,
            'episode' => isset($mark->series_episode) ? (int) $mark->series_episode : null,
            'siblings' => [],
            'prev_id' => null,
            'next_id' => null,
        ];
        if (! $base['name']) {
            return $base;
        }

        $rows = Discussion::query()
            ->whereVisibleTo($actor)
            ->where('discussions.user_id', (int) $discussion->user_id)
            ->whereIn('discussions.id', function ($query) {
                $query->select('discussion_tag.discussion_id')
                    ->from('discussion_tag')
                    ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                    ->where('tags.slug', $this->seriesTagSlug());
            })
            ->join('hooey_discussion_marks', 'hooey_discussion_marks.discussion_id', '=', 'discussions.id')
            ->where('hooey_discussion_marks.series_name', $base['name'])
            ->orderBy('hooey_discussion_marks.series_episode')
            ->orderBy('discussions.id')
            ->get(['discussions.id', 'discussions.title', 'discussions.slug',
                'hooey_discussion_marks.series_episode']);

        $siblings = [];
        $index = null;
        foreach ($rows as $i => $row) {
            $siblings[] = [
                'id' => (int) $row->id,
                'title' => $row->title,
                'slug' => $row->slug,
                'episode' => (int) $row->series_episode,
                'current' => (int) $row->id === (int) $discussion->id,
            ];
            if ((int) $row->id === (int) $discussion->id) {
                $index = $i;
            }
        }
        $base['siblings'] = $siblings;
        if ($index !== null) {
            $base['prev_id'] = $siblings[$index - 1]['id'] ?? null;
            $base['next_id'] = $siblings[$index + 1]['id'] ?? null;
        }

        return $base;
    }

    /** Stored times are UTC; display in Beijing time. */
    private function formatTime($value): ?string
    {
        if (! $value) {
            return null;
        }

        return Carbon::parse((string) $value, 'UTC')
            ->setTimezone('Asia/Shanghai')
            ->format('Y-m-d H:i');
    }
}
