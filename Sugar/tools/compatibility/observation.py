#    SugarCubes - composable workflow units for ComfyUI
#    Copyright (C) 2026  Artificial Sweetener and contributors
#
#    This program is free software: you can redistribute it and/or modify
#    it under the terms of the GNU Affero General Public License as published by
#    the Free Software Foundation, either version 3 of the License, or
#    (at your option) any later version.
#
#    This program is distributed in the hope that it will be useful,
#    but WITHOUT ANY WARRANTY; without even the implied warranty of
#    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
#    GNU Affero General Public License for more details.
#
#    You should have received a copy of the GNU Affero General Public License
#    along with this program.  If not, see <https://www.gnu.org/licenses/>.
"""Describe one host assumption at the source line that depends on it."""

from dataclasses import dataclass, field


@dataclass(frozen=True, order=True, slots=True)
class Touch:
    """Keep the source location independently of its line-number-insensitive review identity.

    `enclosing` names the declarations around the site for a finding's reader. It stays out
    of equality, so two scanners that agree on a site still deduplicate to one observation.
    """

    path: str
    line: int
    kind: str
    assumption: str
    intent: str = ""
    declaration_owner: str = ""
    native_dependency: str = ""
    plain_read: str = ""
    column: int = 0
    public_call: str = ""
    end_line: int = 0
    end_column: int = 0
    typed_member: str = ""
    member_declaration: str = ""
    editor_schema_field: str = ""
    scoped_dependency: str = ""
    scope_source: str = ""
    enclosing: str = field(default="", compare=False)
