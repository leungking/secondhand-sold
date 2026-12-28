<?php

namespace Hooey\SecondhandSold\Search;

use Flarum\Search\Filter\FilterInterface;
use Flarum\Search\SearchState;
use Flarum\Settings\SettingsRepositoryInterface;
use Illuminate\Database\Capsule\Manager as DB;

/**
 * Discussion search filter: filter[secondhand]=<value>.
 *
 * Values on the secondhand tag: sell （出售， not sold, not want),
 * want （求购， not sold, marked want), sold （已售）, onsale
 * (legacy: sell + want). The list is narrowed to the secondhand
 * tag, so a stray value on another board shows that board's
 * matching discussions only. Sticky discussions are left out when
 * exclude_sticky is on, matching the badges and counts. Unknown
 * values and a disabled extension leave the list untouched.
 *
 * @implements FilterInterface<\Flarum\Search\Database\DatabaseSearchState>
 */
class SecondhandFilter implements FilterInterface
{
    private const VALUES = ['sell', 'want', 'sold', 'onsale'];

    public function __construct(private SettingsRepositoryInterface $settings)
    {
    }

    public function getFilterKey(): string
    {
        return 'secondhand';
    }

    public function filter(SearchState $state, string|array $value, bool $negate): void
    {
        $value = is_array($value) ? (string) reset($value) : $value;
        $value = strtolower(trim($value));
        if ($negate) {
            $value = match ($value) {
                'sold' => 'onsale',
                'onsale' => 'sold',
                'sell' => 'want',
                'want' => 'sell',
                default => $value,
            };
        }
        if (! in_array($value, self::VALUES, true)) {
            return;
        }
        if ($this->setting('enabled', '1') === '0') {
            return;
        }

        $slug = $this->slug('tag_slug', 'secondhand');

        $query = $state->getQuery();
        $query->whereIn('discussions.id', function ($sub) use ($slug) {
            $sub->select('discussion_tag.discussion_id')
                ->from('discussion_tag')
                ->join('tags', 'tags.id', '=', 'discussion_tag.tag_id')
                ->where('tags.slug', $slug);
        });

        if ($this->setting('exclude_sticky', '1') !== '0'
            && DB::schema()->hasColumn('discussions', 'is_sticky')) {
            $query->where('discussions.is_sticky', false);
        }

        $soldIds = function ($sub) {
            $sub->select('discussion_id')->from('hooey_secondhand_sold');
        };
        $wantIds = function ($sub) {
            $sub->select('discussion_id')->from('hooey_discussion_marks')->where('kind', 'want');
        };

        switch ($value) {
            case 'sold':
                $query->whereIn('discussions.id', $soldIds);
                break;
            case 'onsale':
                $query->whereNotIn('discussions.id', $soldIds);
                break;
            case 'want':
                $query->whereNotIn('discussions.id', $soldIds)
                    ->whereIn('discussions.id', $wantIds);
                break;
            case 'sell':
                $query->whereNotIn('discussions.id', $soldIds)
                    ->whereNotIn('discussions.id', $wantIds);
                break;
        }
    }

    private function slug(string $key, string $default): string
    {
        $slug = trim($this->setting($key, $default));

        return $slug === '' ? $default : $slug;
    }

    private function setting(string $key, string $default): string
    {
        $value = $this->settings->get('leungking-secondhand-sold.'.$key, $default);

        return $value === null ? $default : (string) $value;
    }
}
