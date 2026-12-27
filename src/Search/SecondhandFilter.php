<?php

namespace Hooey\SecondhandSold\Search;

use Flarum\Search\Filter\FilterInterface;
use Flarum\Search\SearchState;
use Flarum\Settings\SettingsRepositoryInterface;
use Illuminate\Database\Capsule\Manager as DB;

/**
 * Discussion search filter: filter[secondhand]=sold|onsale.
 *
 * Narrows the list to discussions in the configured secondhand tag
 * with the requested status (sold = a hooey_secondhand_sold row
 * exists, onsale = none). Sticky discussions are left out of both
 * when exclude_sticky is on, matching the badges and counts.
 * Unknown values and a disabled extension leave the list untouched.
 *
 * @implements FilterInterface<\Flarum\Search\Database\DatabaseSearchState>
 */
class SecondhandFilter implements FilterInterface
{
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
        if ($value !== 'sold' && $value !== 'onsale') {
            return;
        }
        if ($negate) {
            $value = $value === 'sold' ? 'onsale' : 'sold';
        }
        if ($this->setting('enabled', '1') === '0') {
            return;
        }

        $slug = trim($this->setting('tag_slug', 'secondhand'));
        if ($slug === '') {
            $slug = 'secondhand';
        }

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
        if ($value === 'sold') {
            $query->whereIn('discussions.id', $soldIds);
        } else {
            $query->whereNotIn('discussions.id', $soldIds);
        }
    }

    private function setting(string $key, string $default): string
    {
        $value = $this->settings->get('leungking-secondhand-sold.'.$key, $default);

        return $value === null ? $default : (string) $value;
    }
}
