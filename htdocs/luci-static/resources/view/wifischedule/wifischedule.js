// Copyright (c) 2016, prpl Foundation
//
// Permission to use, copy, modify, and/or distribute this software for any purpose with or without
// fee is hereby granted, provided that the above copyright notice and this permission notice appear
// in all copies.
//
// THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE
// INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE
// FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
// LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
// ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
//
// Author: Nils Koenig <openwrt@newk.it>
// JS version: Ramon van Gorkom 


'use strict';
'require view';
'require form';
'require ui'; /* 自定义 UICheckboxGroup 继承 ui.AbstractElement（须显式 require，否则 ui 未注入） */
'require fs';
'require uci';
'require dom'; /* renderWidget 自绘 checkbox 依赖 E()（LuCI 对 'require dom' 注入 E = dom.create） */

function timeValidator(value, desc) {
	if (value !== null) {
		const matches = value.match(/^(\d\d?):(\d\d?)$/);
		if (matches) {
			const h = parseInt(matches[1], 10);
			const m = parseInt(matches[2], 10);
			if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
				return true;
			}
		}
	}
	return _('The value %s is invalid').format(desc);
}

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(fs.stat('/sbin/wifi'), null),
			L.resolveDefault(fs.stat('/usr/bin/wifi_schedule.sh'), null),
			L.resolveDefault(fs.exec_direct('/usr/bin/wifi_schedule.sh', [ 'getmodules' ]), null),
			L.resolveDefault(fs.stat('/usr/bin/iwinfo'), null)
		]);
	},


	render: function (data) {
		var m, s, o, oUnloadmodules, oModules;

		m = new form.Map('wifi_schedule', _('Wifi Schedule'),_('Defines a schedule when to turn on and off wifi.'));

		s = m.section(form.TypedSection, 'global', _('Manual control'));
		s.optional = false;
		s.rmempty = false;
		s.anonymous = true;

		o = s.option(form.Button, '', _('Activate wifi'));
		o.onclick = function (section, value) {
			fs.exec('/usr/bin/wifi_schedule.sh', ['start', 'manual']);
		}

		o = s.option(form.Button, '', _('Disable wifi gracefully'));
		o.onclick = function (section, value) {
			fs.exec('/usr/bin/wifi_schedule.sh', ['stop', 'manual']);
		}

		o = s.option(form.Button, '', _('Disable wifi forced'));
		o.onclick = function (section, value) {
			fs.exec('/usr/bin/wifi_schedule.sh', ['forcestop', 'manual']);
		}

		s = m.section(form.TypedSection, 'global', _('Global Settings'));
		s.optional = false;
		s.rmempty = false;
		s.anonymous = true;

		o = s.option(form.Flag, 'enabled', _('Enable Wifi Schedule'));
		o.optional = false;
		o.rmempty = false;
		o.validate = function(section_id, value) {
			return value !== '1' || (data[0] && data[1]) ? true : _('Could not find required /usr/bin/wifi_schedule.sh or /sbin/wifi');
		};


		o = s.option(form.Flag, 'logging', _('Enable logging'));
		o.optional = false;
		o.rmempty = false;
		o.default = 0;

		o = s.option(form.Flag, 'unload_modules', _('Unload Modules (experimental; saves more power)'));
		o.optional = false;
		o.rmempty = false;
		o.default = 0;

		o = s.option(form.TextValue, 'modules', 'Modules to unload')
		o.depends('unload_modules', '1');
		o.wrap = 'off';
		o.rows = 10;
		o.cfgvalue = function (section) {
			let mod = uci.get('wifi_schedule', section, 'modules');
			if (!mod) mod = "";
			return mod.replace(/ /g, "\r\n");
		}
		o.write = function (section, value) {
			var valueList = value.replace(/[\r\n]+/g, " ").replace(/\s+$/, '');
			return uci.set('wifi_schedule', section, 'modules', valueList);
		}

		o = s.option(form.DummyValue, 'detectedmodules', _('Modules detected'));
		o.depends('unload_modules', '1');
		o.default = data[2];

		s = m.section(form.TypedSection, 'entry', _('Schedule events'));
		s.addremove = true;

		o = s.option(form.Flag, 'enabled', _('Enable mode'));
		o.rmempty = false;
		o.optional = false;

		/* Restrict selectable weekdays by module name:
		   Weekday  -> Mon..Thu, any combination
		   Friday / Saturday / Sunday -> that single day only.
		   Any other module name keeps all 7 days selectable. */
		const DAY_LIMITS = {
			'weekday':  ['Monday', 'Tuesday', 'Wednesday', 'Thursday'],
			'friday':   ['Friday'],
			'saturday': ['Saturday'],
			'sunday':   ['Sunday']
		};
		const DAYS_ALL = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];

		/* Flat inline checkbox group (no dropdown to open).
		   Extends ui.AbstractElement (= the UIElement base class) and binds
		   itself to the frame element via dom.bindClassInstance(), exactly
		   like the official ui.Select/ui.Dropdown widgets do. form.js's save
		   chain (formvalue -> getUIElement -> dom.findClassInstance ->
		   getValue) then keeps working untouched: the frame element carries
		   id = cbid so findElement('id', cbid) finds it, and getValue()
		   returns the array of checked days (empty array -> '' -> option
		   removed from uci because rmempty = true, i.e. module inactive). */
		const UICheckboxGroup = ui.AbstractElement.extend({
			__init__(values, choices, options) {
				this.values = L.toArray(values);
				this.choices = L.isObject(choices) ? choices : {};
				this.options = Object.assign({ id: null, disabled: false }, options);
			},
			render() {
				const frameEl = E('div', { 'id': this.options.id, 'class': 'cbi-checkboxgroup' });
				const sep = document.createTextNode(' \xa0 ');
				for (const key of Object.keys(this.choices)) {
					const inputId = this.options.id ? 'widget.%s.%s'.format(this.options.id, key) : null;
					frameEl.appendChild(E('span', { 'class': 'cbi-checkbox' }, [
						E('input', {
							'id': inputId,
							'type': 'checkbox',
							'class': 'cbi-input-checkbox',
							'value': key,
							'checked': (this.values.indexOf(key) > -1) ? '' : null,
							'disabled': this.options.disabled ? '' : null
						}),
						E('label', { 'for': inputId }),
						E('span', {
							'click': function(ev) {
								ev.currentTarget.previousElementSibling.previousElementSibling.click();
							}
						}, [ this.choices[key] ?? key ])
					]));
					frameEl.appendChild(sep.cloneNode());
				}
				return this.bind(frameEl);
			},
			bind(frameEl) {
				this.node = frameEl;
				const cbs = frameEl.querySelectorAll('input[type="checkbox"]');
				for (let i = 0; i < cbs.length; i++) {
					this.setUpdateEvents(cbs[i], 'change', 'click', 'blur');
					this.setChangeEvents(cbs[i], 'change', 'click');
				}
				dom.bindClassInstance(frameEl, this);
				return frameEl;
			},
			getValue() {
				const rv = [];
				const cbs = this.node.querySelectorAll('input[type="checkbox"]');
				for (let i = 0; i < cbs.length; i++)
					if (cbs[i].checked)
						rv.push(cbs[i].value);
				return rv;
			},
			setValue(value) {
				const vals = L.toArray(value);
				const cbs = this.node.querySelectorAll('input[type="checkbox"]');
				for (let i = 0; i < cbs.length; i++)
					cbs[i].checked = (vals.indexOf(cbs[i].value) > -1);
			}
		});

		o = s.option(form.MultiValue, 'daysofweek', _('Day(s) of Week'));
		o.rmempty = true; /* 不勾选任何星期 = 该模块不生效（空值时 uci 删除该选项，脚本端对空值不生成 cron） */
		o.optional = false;
		o.description = _('不点开直接平铺勾选；不勾选任何星期则该模块不生效。Weekday 可勾周一~周四任意组合，Friday/Saturday/Sunday 各自锁定对应单日');
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			const allow = DAY_LIMITS[String(section_id ?? '').toLowerCase()] ?? DAYS_ALL;
			const choices = {};
			for (const d of allow)
				choices[d] = _(d);
			const widget = new UICheckboxGroup(
				(cfgvalue != null) ? cfgvalue : this.default,
				choices,
				{
					'id': this.cbid(section_id),
					'disabled': (this.readonly != null) ? this.readonly : this.map.readonly
				}
			);
			return widget.render();
		};
		o.validate = function(section_id, value) {
			const allow = DAY_LIMITS[String(section_id ?? '').toLowerCase()];
			if (!allow) return true;
			for (const d of (Array.isArray(value) ? value : L.toArray(value)))
				if (allow.indexOf(String(d)) === -1)
					return _('Only %s may be selected for module "%s"').format(allow.join(', '), section_id);
			return true;
		};
		o.write = function(section_id, value) {
			return this.super('write', [ section_id, L.toArray(value).join(' ') ]);
		};

		o = s.option (form.Value, 'starttime', _('Start WiFi'));
		o.rmempty = false;
		o.optional = false;
		for (let hour = 0; hour <= 23; hour++) {
			o.value(`${hour.toString().padStart(2, '0')}:00`);
		}
		o.validate = function(section_id, value) {
			return timeValidator(value, _('Start Time'))
		};

		o = s.option (form.Value, 'stoptime', _('Stop WiFi'));
		o.rmempty = false;
		o.optional = false;
		for (let hour = 0; hour <= 24; hour++) {
			o.value(`${hour.toString().padStart(2, '0')}:00`);
		}
		o.validate = function(section_id, value) {
			/* 24:00 = end of day (requires the patched wifi_schedule.sh;
			   it skips the illegal hour-24 cron line and relies on the
			   daily midnight convergence job instead) */
			if (value === '24:00') return true;
			return timeValidator(value, _('Stop Time'))
		};

		o = s.option(form.Flag, 'forcewifidown', _('Force disabling wifi even if stations associated'));
		o.default = false;
		o.rmempty = false;
		o.validate = function(section_id, value) {
			return value !== '0' || data[3] ? true : _("Could not find required program /usr/bin/iwinfo");
		};

		return m.render()
	},
	handleSaveApply: function (ev, mode) {
		var Fn = L.bind(function() {
			fs.exec('/usr/bin/wifi_schedule.sh', ['cron']);
			document.removeEventListener('uci-applied',Fn);
		});
		document.addEventListener('uci-applied', Fn);
		this.super('handleSaveApply', [ev, mode]);
	},
});
