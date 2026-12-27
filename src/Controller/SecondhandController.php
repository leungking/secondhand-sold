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
 * Secondhand sold marker.
 *
 * GET  /api/hooey/secondhand-config        public config + counts
 * GET  /api/hooey/secondhand-list?ids=1,2  status map for list badges
 * GET  /api/hooey/secondhand/{id}          status for one discussion
 * POST /api/hooey/secondhand/{id}/toggle   {sold: bool}
 *
 * Rules:
 * - Only discussions carrying the configured secondhand tag (default
 *   slug "secondhand") take part. Anything else is inert.
 * - A discussion is 在售 (on sale) by default; a row in
 *   hooey_secondhand_sold means 已售 (sold). Marking back on sale
 *   deletes the row. Both directions are idempotent.
 * - Only the discussion author or an admin may change the status.
 * - Sticky discussions (e.g. a board rules post) are excluded by
 *   default: no badge, no card, not counted, not in either filter.
 * - List filtering is server-side via the "secondhand" discussion
 *   search filter (filter[secondhand]=sold|onsale), so pagination
 *   stays correct; see Search\SecondhandFilter.
 */
class SecondhandController implements RequestHandlerInterface
{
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

        if (str_ends_with($path, '/toggle')) {
            $body = $request->getParsedBody();
            $body = is_array($body) ? $body : [];

            return $this->toggle($actor, $discussion, ! empty($body['sold']));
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
            'onsale_count' => $counts['onsale'],
            'sold_count' => $counts['sold'],
            'total_count' => $counts['onsale'] + $counts['sold'],
        ];
    }

    /** Visible secondhand discussions, split by status. */
    private function counts(User $actor): array
    {
        $base = Discussion::query()
            ->whereVisibleTo($actor)
            ->whereIn('discussions.id', function ($query) {
                $query->select('discussion_tag.discussion_id')
                    ->from('discussion_tag')
                    ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                    ->where('tags.slug', $this->tagSlug());
            });
        if ($this->on('exclude_sticky') && DB::schema()->hasColumn('discussions', 'is_sticky')) {
            $base->where('discussions.is_sticky', false);
        }

        $total = (clone $base)->count('discussions.id');
        $sold = (clone $base)
            ->whereIn('discussions.id', function ($query) {
                $query->select('discussion_id')->from('hooey_secondhand_sold');
            })
            ->count('discussions.id');

        return ['sold' => $sold, 'onsale' => max(0, $total - $sold)];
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

        // Only discussions the actor can see, in the secondhand tag.
        $discussions = Discussion::query()
            ->whereVisibleTo($actor)
            ->whereIn('discussions.id', $ids)
            ->whereIn('discussions.id', function ($query) {
                $query->select('discussion_tag.discussion_id')
                    ->from('discussion_tag')
                    ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                    ->where('tags.slug', $this->tagSlug());
            })
            ->get(DB::schema()->hasColumn('discussions', 'is_sticky')
                ? ['discussions.id', 'discussions.is_sticky']
                : ['discussions.id']);

        $soldIds = DB::table('hooey_secondhand_sold')
            ->whereIn('discussion_id', $ids)
            ->pluck('discussion_id')
            ->map(fn ($v) => (int) $v)
            ->all();

        $items = [];
        foreach ($discussions as $discussion) {
            if ($this->isExcluded($discussion)) {
                continue;
            }
            $items[(string) $discussion->id] = [
                'sold' => in_array((int) $discussion->id, $soldIds, true),
            ];
        }

        return new JsonResponse(['data' => [
            'enabled' => true,
            'show_onsale_badge' => $this->on('show_onsale_badge'),
            'items' => $items === [] ? new \stdClass() : $items,
        ]]);
    }

    private function toggle(User $actor, Discussion $discussion, bool $sold): ResponseInterface
    {
        if (! $this->isSecondhand($discussion) || $this->isExcluded($discussion)) {
            return new JsonResponse(['errors' => [['detail' => '该帖不在二手板块。']]], 422);
        }
        if (! $this->canMark($actor, $discussion)) {
            return new JsonResponse(['errors' => [['detail' => '只有发帖作者或管理员可以标记已售/在售。']]], 403);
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

    private function payload(User $actor, Discussion $discussion): array
    {
        $isSecondhand = $this->isSecondhand($discussion) && ! $this->isExcluded($discussion);
        $row = $isSecondhand
            ? DB::table('hooey_secondhand_sold')->where('discussion_id', (int) $discussion->id)->first()
            : null;

        return [
            'enabled' => true,
            'discussion_id' => (int) $discussion->id,
            'is_secondhand' => $isSecondhand,
            'sold' => $row !== null,
            'sold_at' => $row ? $this->formatTime($row->sold_at) : null,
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
