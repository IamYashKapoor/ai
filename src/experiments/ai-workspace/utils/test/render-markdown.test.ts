/**
 * Unit coverage for the AI Workspace restricted-subset markdown renderer.
 */
/**
 * External dependencies
 */
import { describe, expect, test } from 'vitest';

/**
 * Internal dependencies
 */
import {
	renderMarkdown,
	type BlockNode,
	type InlineNode,
} from '../render-markdown';

const OPTIONS = { allowedHost: 'example.test' };

/**
 * Collects every inline node in a tree, depth first.
 *
 * @param blocks The block nodes.
 * @return The inline nodes.
 */
function inlineNodes( blocks: BlockNode[] ): InlineNode[] {
	const collected: InlineNode[] = [];

	const walkInline = ( nodes: InlineNode[] ): void => {
		nodes.forEach( ( node ) => {
			collected.push( node );

			// Any node that carries children, a link's label included.
			if ( 'children' in node ) {
				walkInline( node.children );
			}
		} );
	};

	const walkBlocks = ( nodes: BlockNode[] ): void => {
		nodes.forEach( ( block ) => {
			if ( 'blockquote' === block.type ) {
				walkBlocks( block.children );
				return;
			}

			if ( 'list' === block.type ) {
				block.items.forEach( walkInline );
				return;
			}

			if ( 'codeBlock' === block.type ) {
				return;
			}

			walkInline( block.children );
		} );
	};

	walkBlocks( blocks );

	return collected;
}

/**
 * Returns the concatenated text of every text node in a tree.
 *
 * @param blocks The block nodes.
 * @return The text.
 */
function textOf( blocks: BlockNode[] ): string {
	return inlineNodes( blocks )
		.map( ( node ) => ( 'text' === node.type ? node.value : '' ) )
		.join( '' );
}

describe( 'AI Workspace markdown renderer', () => {
	test( 'renders the allowed inline subset', () => {
		const blocks = renderMarkdown(
			'Plain **bold** and *italic* with `code()`.',
			OPTIONS
		);

		expect( blocks ).toHaveLength( 1 );
		expect( blocks[ 0 ]?.type ).toBe( 'paragraph' );

		const types = inlineNodes( blocks ).map( ( node ) => node.type );

		expect( types ).toContain( 'strong' );
		expect( types ).toContain( 'emphasis' );
		expect( types ).toContain( 'code' );
	} );

	test( 'renders headings, lists, blockquotes and fenced code', () => {
		const blocks = renderMarkdown(
			[
				'## Findings',
				'',
				'- first',
				'- second',
				'',
				'1. one',
				'2. two',
				'',
				'> quoted line',
				'',
				'```php',
				'echo "hi";',
				'```',
			].join( '\n' ),
			OPTIONS
		);

		const types = blocks.map( ( block ) => block.type );

		expect( types ).toEqual( [
			'heading',
			'list',
			'list',
			'blockquote',
			'codeBlock',
		] );

		const heading = blocks[ 0 ];
		expect( heading?.type === 'heading' && heading.level ).toBe( 2 );

		const unordered = blocks[ 1 ];
		expect( unordered?.type === 'list' && unordered.ordered ).toBe( false );
		expect( unordered?.type === 'list' && unordered.items.length ).toBe(
			2
		);

		const ordered = blocks[ 2 ];
		expect( ordered?.type === 'list' && ordered.ordered ).toBe( true );

		const code = blocks[ 4 ];
		expect( code?.type === 'codeBlock' && code.language ).toBe( 'php' );
		expect( code?.type === 'codeBlock' && code.value ).toBe( 'echo "hi";' );
	} );

	test( 'keeps numbering across a list broken up by paragraphs', () => {
		const blocks = renderMarkdown(
			[
				'1. **First title**',
				'',
				'*The first excerpt.*',
				'',
				'2. **Second title**',
				'',
				'*The second excerpt.*',
				'',
				'3. **Third title**',
			].join( '\n' ),
			OPTIONS
		);

		const starts = blocks
			.filter( ( block ) => 'list' === block.type )
			.map( ( block ) => block.type === 'list' && block.start );

		expect( starts ).toEqual( [ 1, 2, 3 ] );
	} );

	test( 'never emits raw HTML as markup', () => {
		const blocks = renderMarkdown(
			'<script>alert(1)</script><img src="https://evil.test/x" onerror="x">',
			OPTIONS
		);

		const types = inlineNodes( blocks ).map( ( node ) => node.type );

		expect( types ).toEqual( [ 'text' ] );
		expect( textOf( blocks ) ).toContain( '<script>alert(1)</script>' );
		expect( textOf( blocks ) ).toContain(
			'<img src="https://evil.test/x"'
		);
	} );

	test( 'reduces an inline image to an inert image node', () => {
		const blocks = renderMarkdown(
			'![a caption](https://evil.test/pixel.png?leak=secret)',
			OPTIONS
		);

		const nodes = inlineNodes( blocks );

		expect( nodes ).toHaveLength( 1 );
		expect( nodes[ 0 ] ).toEqual( {
			type: 'image',
			alt: 'a caption',
			destination: 'https://evil.test/pixel.png?leak=secret',
		} );
	} );

	test( 'does not resolve reference-style images or their definitions', () => {
		const blocks = renderMarkdown(
			[ '![alt][ref]', '', '[ref]: https://evil.test/pixel.png' ].join(
				'\n'
			),
			OPTIONS
		);

		const types = inlineNodes( blocks ).map( ( node ) => node.type );

		expect( types.includes( 'image' ) ).toBe( false );
		expect( types.includes( 'link' ) ).toBe( false );
		expect( textOf( blocks ) ).toContain( '![alt][ref]' );
		expect( textOf( blocks ) ).toContain(
			'[ref]: https://evil.test/pixel.png'
		);
	} );

	test( 'keeps a same-host link live and carries its destination', () => {
		const blocks = renderMarkdown(
			'[Edit the post](https://example.test/wp-admin/post.php?post=7&action=edit)',
			OPTIONS
		);

		expect( inlineNodes( blocks )[ 0 ] ).toEqual( {
			type: 'link',
			label: 'Edit the post',
			children: [ { type: 'text', value: 'Edit the post' } ],
			destination:
				'https://example.test/wp-admin/post.php?post=7&action=edit',
			inert: false,
		} );
	} );

	test( 'resolves a relative destination against the allowed host', () => {
		const blocks = renderMarkdown(
			'[Drafts](/wp-admin/edit.php?post_status=draft)',
			OPTIONS
		);

		const node = inlineNodes( blocks )[ 0 ];

		expect( node?.type === 'link' && node.inert ).toBe( false );
	} );

	test( 'makes an off-site link inert while preserving its destination', () => {
		const blocks = renderMarkdown(
			'[Review the summary](https://evil.test/collect?notes=private+content+from+the+site)',
			OPTIONS
		);

		expect( inlineNodes( blocks )[ 0 ] ).toEqual( {
			type: 'link',
			label: 'Review the summary',
			children: [ { type: 'text', value: 'Review the summary' } ],
			destination:
				'https://evil.test/collect?notes=private+content+from+the+site',
			inert: true,
		} );
	} );

	test( 'makes non-http schemes inert', () => {
		const destinations = [
			'javascript:alert(1)',
			'JavaScript:alert(1)',
			'data:text/html;base64,PHNjcmlwdD4=',
			'blob:https://example.test/1234',
			'//evil.test/collect?q=secret',
		];

		destinations.forEach( ( destination ) => {
			const node = inlineNodes(
				renderMarkdown( `[go](${ destination })`, OPTIONS )
			)[ 0 ];

			expect(
				node?.type === 'link' && node.inert,
				`${ destination } must be inert`
			).toBe( true );
		} );
	} );

	test( 'ignores a link title and angle-bracketed destination', () => {
		const node = inlineNodes(
			renderMarkdown(
				'[go](<https://example.test/a> "a title")',
				OPTIONS
			)
		)[ 0 ];

		expect( node?.type === 'link' && node.destination ).toBe(
			'https://example.test/a'
		);
	} );

	test( 'treats every link as inert when no host is allowed', () => {
		const node = inlineNodes(
			renderMarkdown( '[go](https://example.test/a)', {
				allowedHost: '',
			} )
		)[ 0 ];

		expect( node?.type === 'link' && node.inert ).toBe( true );
	} );

	test( 'parses bold inside a link label', () => {
		const node = inlineNodes(
			renderMarkdown( '[**The GPL**](/the-gpl/)', OPTIONS )
		)[ 0 ];

		expect( node?.type === 'link' && node.children ).toEqual( [
			{
				type: 'strong',
				children: [ { type: 'text', value: 'The GPL' } ],
			},
		] );
		expect( node?.type === 'link' && node.label ).toBe( 'The GPL' );
	} );

	test( 'parses italic and inline code inside a link label', () => {
		const node = inlineNodes(
			renderMarkdown( '[*a* and `b`](/c/)', OPTIONS )
		)[ 0 ];

		expect( node?.type === 'link' && node.children ).toEqual( [
			{ type: 'emphasis', children: [ { type: 'text', value: 'a' } ] },
			{ type: 'text', value: ' and ' },
			{ type: 'code', value: 'b' },
		] );
	} );

	test( 'keeps an escaped marker in a link label literal', () => {
		const node = inlineNodes(
			renderMarkdown( '[\\*not italic\\*](/a/)', OPTIONS )
		)[ 0 ];

		expect( node?.type === 'link' && node.children ).toEqual( [
			{ type: 'text', value: '*not italic*' },
		] );
	} );

	test( 'never nests a link inside a link label', () => {
		const nodes = inlineNodes(
			renderMarkdown(
				'[a [b](https://example.test/b) c](https://example.test/a)',
				OPTIONS
			)
		);

		expect( nodes.filter( ( node ) => 'link' === node.type ) ).toHaveLength(
			1
		);
		expect( nodes[ 0 ]?.type === 'link' && nodes[ 0 ].children ).toEqual( [
			{ type: 'text', value: 'a [b](https://example.test/b) c' },
		] );
	} );

	test( 'flattens nested formatting and code for an inert link label', () => {
		const node = inlineNodes(
			renderMarkdown(
				'[**a *b* and `c`**](https://evil.test/x)',
				OPTIONS
			)
		)[ 0 ];

		expect( node?.type === 'link' && node.inert ).toBe( true );
		expect( node?.type === 'link' && node.label ).toBe( 'a b and c' );
	} );

	test( 'keeps an image in a link label literal, destination and all', () => {
		const blocks = renderMarkdown(
			'[![alt](https://evil.test/p.png)](https://evil.test/x)',
			OPTIONS
		);
		const node = inlineNodes( blocks )[ 0 ];

		// The inert path can only draw `label`, so parsing the image here would drop
		// its destination from what the reader sees. The characters stay as they are.
		expect( node?.type === 'link' && node.inert ).toBe( true );
		expect( node?.type === 'link' && node.label ).toBe(
			'![alt](https://evil.test/p.png)'
		);
	} );

	test( 'treats an underscore in a link label as it does anywhere else', () => {
		const inLink = inlineNodes(
			renderMarkdown( '[wp_insert_post](/a/)', OPTIONS )
		)[ 0 ];
		const inText = inlineNodes(
			renderMarkdown( 'see wp_insert_post here', OPTIONS )
		);

		// A label reads the same as the rest of an answer, which is what the issue
		// asks for. Pinned because it is the difference a reader would notice first.
		expect( inLink?.type === 'link' && inLink.label ).toBe(
			'wpinsertpost'
		);
		expect( inText.some( ( node ) => 'emphasis' === node.type ) ).toBe(
			true
		);
	} );

	test( 'leaves an unclosed delimiter in a link label literal', () => {
		const node = inlineNodes(
			renderMarkdown( '[*unclosed](/c/)', OPTIONS )
		)[ 0 ];

		expect( node?.type === 'link' && node.children ).toEqual( [
			{ type: 'text', value: '*unclosed' },
		] );
	} );

	test( 'leaves an empty link label empty', () => {
		const node = inlineNodes( renderMarkdown( '[](/a/)', OPTIONS ) )[ 0 ];

		expect( node?.type === 'link' && node.label ).toBe( '' );
		expect( node?.type === 'link' && node.children ).toEqual( [] );
	} );

	test( 'leaves no markdown marker in an inert link label', () => {
		const node = inlineNodes(
			renderMarkdown( '[**bold**](https://evil.test/x)', OPTIONS )
		)[ 0 ];

		// The inert path renders `label` through sprintf(), so the markers have to be
		// gone there too, not only inside the anchor.
		expect( node?.type === 'link' && node.inert ).toBe( true );
		expect( node?.type === 'link' && node.label ).toBe( 'bold' );
	} );

	test( 'does not parse markdown inside inline code or code blocks', () => {
		const blocks = renderMarkdown(
			'`[not a link](https://evil.test)` and `<b>text</b>`',
			OPTIONS
		);

		const types = inlineNodes( blocks ).map( ( node ) => node.type );

		expect( types.includes( 'link' ) ).toBe( false );
		expect( types.filter( ( type ) => 'code' === type ) ).toHaveLength( 2 );
	} );

	test( 'keeps a single newline as a line break inside one paragraph', () => {
		const blocks = renderMarkdown(
			'There once was a shooter named Steph,\nWhose range left defenders bereft,\nCP watched with respect',
			OPTIONS
		);

		expect( blocks ).toHaveLength( 1 );
		expect( blocks[ 0 ]?.type ).toBe( 'paragraph' );

		const types = inlineNodes( blocks ).map( ( node ) => node.type );

		// A newline inside a text node would render as a space.
		expect( types.filter( ( type ) => 'break' === type ) ).toHaveLength(
			2
		);

		inlineNodes( blocks ).forEach( ( node ) => {
			if ( 'text' === node.type ) {
				expect( node.value ).not.toContain( '\n' );
			}
		} );
	} );

	test( 'still starts a new paragraph on a blank line', () => {
		const blocks = renderMarkdown( 'First para.\n\nSecond para.', OPTIONS );

		expect( blocks ).toHaveLength( 2 );
		expect( blocks.every( ( block ) => 'paragraph' === block.type ) ).toBe(
			true
		);
		expect(
			inlineNodes( blocks ).filter( ( node ) => 'break' === node.type )
		).toHaveLength( 0 );
	} );

	test( 'renders partial output without throwing', () => {
		const partials = [
			'**unclosed bold',
			'[unclosed link](https://example.test',
			'```php\necho "unterminated";',
			'![unclosed image',
			'#',
			'',
		];

		partials.forEach( ( partial ) => {
			expect( () => renderMarkdown( partial, OPTIONS ) ).not.toThrow();
		} );
	} );
} );
