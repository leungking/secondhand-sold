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
 * Secondhand discussion marks.
 *
 * GET  /api/hooey/secondhand-config        public config + counts
 * GET  /api/hooey/secondhand-list?ids=1,2  badge map for lists
 * GET  /api/hooey/secondhand/{id}          status for one discussion
 * POST /api/hooey/secondhand/{id}/toggle   {sold: bool}
 * POST /api/hooey/secondhand/{id}/mark     {kind: want|sell}
 *
 * A discussion in the configured secondhand tag (default
 * "secondhand") is 出售 (sell) by default, 求购 (want) when marked
 * kind=want, and 已售 (sold) while a hooey_secondhand_sold row
 * exists (sold wins over want). Marking back deletes the sold row;
 * both directions idempotent. Only the discussion author or an
 * admin may change marks. Sticky discussions (e.g. a board rules
 * post) are excluded by default: no badge, no card, not counted,
 * in no filter. List filtering is server-side via the "secondhand"
 * discussion search filter (filter[secondhand]=sell|want|sold|
 * onsale), so pagination stays correct; see
 * Search\SecondhandFilter.
 */
class SecondhandController implements RequestHandlerInterface
{
    private const LABELS = [
        'sell' => '出售',
        'want' => '求购',
        'sold' => '已售',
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

    private function tagSlug(): string
    {
        $slug = trim($this->get('tag_slug', 'secondhand'));

        return $slug === '' ? 'secondhand' : $slug;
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

        return new JsonResponse(['data' => $this->payload($actor, $discussion)]);
    }

    private function configPayload(User $actor): array
    {
        $counts = $this->counts($actor);

        return [
            'enabled' => true,
            'tag_slug' => $this->tagSlug(),
            'show_onsale_badge' => $this->on('show_onsale_badge'),
            'show_filter_bar' => $this->on('show_filter_bar'),
            'sell_count' => $counts['sell'],
            'want_count' => $counts['want'],
            'onsale_count' => $counts['sell'] + $counts['want'],
            'sold_count' => $counts['sold'],
            'total_count' => $counts['sell'] + $counts['want'] + $counts['sold'],
        ];
    }

    /** Visible secondhand discussions, sticky excluded per setting. */
    private function boardQuery(User $actor)
    {
        $slug = $this->tagSlug();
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
        $base = $this->boardQuery($actor);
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

    /** Whether a discussion is in the secondhand tag. */
    private function isSecondhand(Discussion $discussion): bool
    {
        return DB::table('discussion_tag')
            ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
            ->where('discussion_tag.discussion_id', (int) $discussion->id)
            ->where('tags.slug', $this->tagSlug())
            ->exists();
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
        if (! $this->isSecondhand($discussion) || $this->isExcluded($discussion)) {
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
        if (! $this->isSecondhand($discussion) || $this->isExcluded($discussion)) {
            return new JsonResponse(['errors' => [['detail' => '该帖不能标记。']]], 422);
        }
        if (! in_array($kind, ['want', 'sell'], true)) {
            return new JsonResponse(['errors' => [['detail' => '标记类型不正确。']]], 422);
        }
        if (! $this->canMark($actor, $discussion)) {
            return new JsonResponse(['errors' => [['detail' => '只有发帖作者或管理员可以标记。']]], 403);
        }

        // sell means "no kind mark".
        $this->upsertMark((int) $discussion->id, (int) $actor->id, [
            'kind' => $kind === 'sell' ? null : $kind,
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

        $slug = $this->tagSlug();

        // Only discussions the actor can see, in the secondhand tag.
        $discussions = Discussion::query()
            ->whereVisibleTo($actor)
            ->whereIn('discussions.id', $ids)
            ->whereIn('discussions.id', function ($query) use ($slug) {
                $query->select('discussion_tag.discussion_id')
                    ->from('discussion_tag')
                    ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                    ->where('tags.slug', $slug);
            })
            ->get(DB::schema()->hasColumn('discussions', 'is_sticky')
                ? ['discussions.id', 'discussions.is_sticky']
                : ['discussions.id']);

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
            $mark = $marks->get($id);
            $status = in_array($id, $soldIds, true)
                ? 'sold'
                : (($mark && $mark->kind === 'want') ? 'want' : 'sell');
            $items[(string) $id] = [
                'board' => 'secondhand',
                'sold' => $status === 'sold',
                'status' => $status,
                'label' => self::LABELS[$status],
            ];
        }

        return new JsonResponse(['data' => [
            'enabled' => true,
            'show_onsale_badge' => $this->on('show_onsale_badge'),
            'items' => $items === [] ? new \stdClass() : $items,
        ]]);
    }

    private function payload(User $actor, Discussion $discussion): array
    {
        $isSecondhand = ! $this->isExcluded($discussion) && $this->isSecondhand($discussion);
        $discussionId = (int) $discussion->id;
        $mark = $isSecondhand ? $this->markRow($discussionId) : null;
        $soldRow = $isSecondhand
            ? DB::table('hooey_secondhand_sold')->where('discussion_id', $discussionId)->first()
            : null;

        $status = $isSecondhand
            ? ($soldRow ? 'sold' : (($mark && $mark->kind === 'want') ? 'want' : 'sell'))
            : null;

        return [
            'enabled' => true,
            'discussion_id' => $discussionId,
            'board' => $isSecondhand ? 'secondhand' : null,
            'is_secondhand' => $isSecondhand,
            'sold' => $soldRow !== null,
            'sold_at' => $soldRow ? $this->formatTime($soldRow->sold_at) : null,
            'kind' => $mark->kind ?? null,
            'status' => $status,
            'status_label' => $status ? self::LABELS[$status] : null,
            'can_mark' => $isSecondhand && $this->canMark($actor, $discussion),
            'logged_in' => ! $actor->isGuest(),
        ];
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
